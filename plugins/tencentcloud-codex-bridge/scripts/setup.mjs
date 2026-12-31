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
  if (!current.matchesTested && process.argv[2]==='--install') {
    const spec='tccli=='+pinned;
    const index='https://pypi.org/simple';
    const python=process.platform==='win32' ? 'python.exe' : 'python3';
    const interpreter=join(managed,binDir,process.platform==='win32' ? 'python.exe' : 'python');
    mkdirSync(dirname(managed),{recursive:true,mode:0o700});
    if (spawnSync('uv',['--version'],{stdio:'ignore'}).status===0) {
      if (!existsSync(interpreter)) run('uv',['venv',managed]);
      run('uv',['pip','install','--python',interpreter,'--default-index',index,spec]);
    } else {
      if (!existsSync(interpreter)) run(python,['-m','venv',managed]);
      run(interpreter,['-m','pip','install','--index-url',index,spec]);
    }
    console.log('Managed TCCLI directory for direct commands:',join(managed,binDir));
    current=await status();
    if (current.version!==pinned) throw new Error('Check the CLI on PATH');
  }
  console.log(JSON.stringify(current,null,2));
  if (!current.version) process.exitCode=1;
}
main().catch(e=>{console.error(safeMessage(e));process.exitCode=1;});
