import { execFile } from 'node:child_process';
import { accessSync, constants, realpathSync, statSync, mkdtempSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { delimiter, isAbsolute, join } from 'node:path';
import { promisify } from 'node:util';

const exec = promisify(execFile);
export const pinned = '3.1.233.1';
export const profilePattern = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;
export const defaultProfile = () => process.env.TCCLI_PROFILE || 'default';
const home = homedir();
export const managed = join(home, '.local', 'share', 'wzy-tencentcloud', pinned);
export const binDir = process.platform === 'win32' ? 'Scripts' : 'bin';

export class SafeError extends Error {}
export function fail(message) { throw new SafeError(message); }
export function safeMessage(error) {
  return error instanceof SafeError ? error.message : 'Unexpected error. Check the local CLI and network. No raw output was returned.';
}

// Do not use shell resolution, relative PATH entries or a tool-supplied executable.
export function findCli() {
  const dirs = [join(managed,binDir), ...(process.env.PATH || '').split(delimiter), join(home,'.local','bin'),
    '/opt/homebrew/bin','/usr/local/bin'];
  for (const dir of new Set(dirs.filter(isAbsolute))) {
    const file = join(dir, process.platform === 'win32' ? 'tccli.exe' : 'tccli');
    try {
      accessSync(file, constants.X_OK);
      if (statSync(file).isFile()) return realpathSync(file);
    } catch { /* try the next location */ }
  }
  return null;
}

function checkProfile(profile) {
  if (!profilePattern.test(profile)) fail('Invalid TCCLI profile name.');
}

export function hasProfile(profile) {
  checkProfile(profile);
  // The official CLI owns OAuth refresh. Never parse or export its credential file.
  try { return statSync(join(home,'.tccli',profile+'.credential')).isFile(); }
  catch { return false; }
}

export function classify(text) {
  if (/FailedOperation\.RefreshTokenError|failed to refresh credential/i.test(text)) return 'FailedOperation.RefreshTokenError';
  if (/AuthFailure\.TokenFailure|credential expired/i.test(text)) return 'AuthFailure.TokenFailure';
  for (const prefix of ['AuthFailure.UnauthorizedOperation','UnauthorizedOperation','AuthFailure',
    'InvalidCredential','InvalidParameter','InvalidRegion','ResourceNotFound','ResourceUnavailable',
    'RequestLimitExceeded','LimitExceeded','FailedOperation','InternalError','UnsupportedOperation']) {
    if (text.includes(prefix)) return prefix;
  }
  if (/PermissionError.*tccli[.]log/.test(text)) return 'LogDirectoryNotWritable';
  if (/secretId is invalid/i.test(text)) return 'LoginRequired';
  if (/timeout|timed out/i.test(text)) return 'Timeout';
  return 'UnverifiedResponse';
}

async function run(file, argv, timeout = 16000, userHome = home) {
  if (!file) fail('TCCLI missing. Run node scripts/setup.mjs --install in the plugin folder.');
  // Named profiles only. Keep inherited cloud credentials and Python override
  // variables out of the subprocess, including when run from a terminal.
  const env = { HOME:userHome, PYTHONUTF8:'1', PYTHONDONTWRITEBYTECODE:'1' };
  for (const key of ['PATH','LANG','LC_ALL','TMPDIR','TMP','TEMP','SystemRoot','USERPROFILE',
                     'HTTP_PROXY','HTTPS_PROXY','NO_PROXY','http_proxy','https_proxy','no_proxy']) {
    if (process.env[key]) env[key]=process.env[key];
  }
  if (process.platform==='win32') env.USERPROFILE=userHome;
  try {
    const {stdout} = await exec(file, argv, {
      timeout, maxBuffer: 512 * 1024, env, cwd:userHome, windowsHide:true, shell:false
    });
    return stdout.trim();
  } catch (e) {
    fail('TCCLI ' + (e.killed ? 'Timeout' : classify(String(e.stderr) + ' ' + String(e.stdout))));
  }
}

export async function status(profile = defaultProfile()) {
  const configured = hasProfile(profile);
  const file = findCli();
  let version = null;
  if (file) {
    // Even --version writes ~/.tccli/log. An offline probe needs no account state.
    const temp=mkdtempSync(join(tmpdir(),'tccli-version-'));
    try { version=await run(file,['--version'],8000,temp); }
    finally { rmSync(temp,{recursive:true,force:true}); }
  }
  if (file && !/^\d+(\.\d+){2,4}$/.test(version)) fail('Unrecognized tccli version.');
  return { profile, configured, version, cliSource:file && file.startsWith(join(managed,binDir)) ? 'managed' : file ? 'system' : null, testedVersion:pinned, matchesTested:version===pinned,
    ...(version===pinned ? {} : {setup:'node scripts/setup.mjs --install'}),
    ...(configured ? {} : {login:'tccli auth login --profile '+profile}) };
}

// Internal, fixed operations only. No "run command" tool or free-form CLI switches.
export async function request({profile,region}, service, action, params, filter) {
  if (!hasProfile(profile)) fail('LoginRequired. Run tccli auth login --profile '+profile);
  const argv = [service,action,'--profile',profile,'--region',region,'--output','json','--timeout','12'];
  for (const [key,value] of Object.entries(params)) {
    argv.push('--'+key, typeof value==='string' ? value : JSON.stringify(value));
  }
  if (filter) argv.push('--filter',filter);
  const text = await run(findCli(), argv);
  let data;
  try { data = JSON.parse(text); }
  catch { fail('TCCLI '+classify(text)); }
  const body = data?.Response ?? data;
  if (body?.Error) fail('TCCLI '+classify(String(body.Error.Code)));
  if (!body || typeof body!=='object' || Array.isArray(body)) fail('TCCLI UnverifiedResponse');
  return body;
}
