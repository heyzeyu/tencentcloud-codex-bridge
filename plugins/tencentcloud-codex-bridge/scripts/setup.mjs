#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { binDir, managed, pinned, safeMessage, status } from '../mcp/cli.mjs';

function run(command,args) {
  const r=spawnSync(command,args,{stdio:'inherit',shell:false});
  if (r.status!==0) throw new Error('Install failed');
}

async function main() {
  let current=await status();
  if (!current.version && process.argv[2]==='--install') {
    const spec='tccli=='+pinned;
    const index='https://pypi.org/simple';
    if (spawnSync('uv',['--version'],{stdio:'ignore'}).status===0) {
      run('uv',['tool','install','--default-index',index,spec]);
      const bin=spawnSync('uv',['tool','dir','--bin'],{encoding:'utf8'});
      if (bin.status===0) console.log('TCCLI bin directory for PATH:',bin.stdout.trim());
    } else {
      const python=process.platform==='win32' ? 'python.exe' : 'python3';
      mkdirSync(dirname(managed),{recursive:true,mode:0o700});
      if (!existsSync(managed)) run(python,['-m','venv',managed]);
      run(join(managed,binDir,python),['-m','pip','install','--index-url',index,spec]);
      console.log('Add this directory to PATH for direct TCCLI commands:',join(managed,binDir));
    }
    current=await status();
    if (current.version!==pinned) throw new Error('Check the CLI on PATH');
  }
  console.log(JSON.stringify(current,null,2));
  if (!current.version) process.exitCode=1;
}
main().catch(e=>{console.error(safeMessage(e));process.exitCode=1;});
