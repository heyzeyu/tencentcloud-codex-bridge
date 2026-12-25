// No real profiles, cloud mutations or API network traffic in this test.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { mkdtempSync, readFileSync, writeFileSync, rmSync, existsSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve, delimiter } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const dir=dirname(fileURLToPath(import.meta.url));
const plugin=process.argv[2]?resolve(process.argv[2]):resolve(dir,'../plugins/tencentcloud-codex-bridge');
const entry=JSON.parse(readFileSync(join(plugin,'.mcp.json'))).mcpServers.tencentcloud;
const home=mkdtempSync(join(tmpdir(),'tc-workbench-test-'));
const env={HOME:home,PATH:home+delimiter+process.env.PATH,TCCLI_PROFILE:'offline'};
const exe=join(home,'tccli');
const tccli=realpathSync(execFileSync('which',['tccli'],{encoding:'utf8'}).trim());
const interpreter=join(dirname(tccli),'python');
const client=new Client({name:'workbench-test',version:'1.0.0'});
async function call(name,args={}) {
  const response=await client.callTool({name,arguments:args});
  assert.ok(!response.isError,name+' '+response.content[0].text);
  return JSON.parse(response.content[0].text);
}
try {
  assert.ok(existsSync(interpreter),'Install tccli in a venv or with uv tool install.');
  writeFileSync(exe,'#!'+interpreter+'\n'+readFileSync(join(dir,'cli-fixture.py'),'utf8'),{mode:0o700});
  execFileSync(exe,['configure','set','region','ap-shanghai','--profile','offline'],{env});
  writeFileSync(join(home,'.tccli/offline.credential'),JSON.stringify({secretId:'fixture',secretKey:'fixture'}),{mode:0o600});
  await client.connect(new StdioClientTransport({command:entry.command,args:entry.args,cwd:plugin,env}));
  const catalog=await client.listTools();
  assert.equal(catalog.tools.length,7);
  const state=await call('check_tencentcloud',{verify:true});
  assert.equal(state.account,'***9012');
  assert.equal(state.regions.length,1);
  const region='ap-shanghai';
  const inv=await call('summarize_tencentcloud_resources',{regions:[region],
    services:['cvm','lighthouse','tke','cls','clb','vpc','redis','cdb']});
  assert.ok(inv.totals.length===8 && inv.totals.every(t=>t.count===5),JSON.stringify(inv.totals));
  const logs=await call('count_tencentcloud_cls_logs',{region,topicId:'3eead47a-1d44-4471-9e5c-8d6ea5aec476',
    start:'2025-10-01T09:00:00+08:00',end:'2025-10-01T09:15:00+08:00',filter:'level:ERROR'});
  assert.equal(logs.matched,31);
  const plan=await call('preview_tencentcloud_cvm_rename',{region,instanceId:'ins-12345678',newName:'demo-new'});
  assert.equal(plan.before,'old');
  assert.ok(!existsSync(join(home,'fake-name')));
  const commit=await call('confirm_tencentcloud_cvm_rename',{previewId:plan.previewId,confirmed:true});
  assert.equal(commit.state,'verified');
  console.log('PASS • SDK stdio, TCCLI '+state.version+' parser, 8 inventory services, CLS and CVM with offline fixtures');
} catch(e) {
  const logfile=join(home,'.tccli/log/tccli.log');
  if (existsSync(logfile)) console.error(readFileSync(logfile,'utf8').slice(-1200));
  throw e;
} finally {
  await client.close();
  rmSync(home,{recursive:true,force:true});
}
