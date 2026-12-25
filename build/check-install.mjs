// Exercise the packaged plugin via the same manifest and SDK used by Codex.
// Only --verify-login permits read-only identity and region queries.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { readFileSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
const plugin=process.argv[2]&&!process.argv[2].startsWith('--') ? resolve(process.argv[2]) :
  fileURLToPath(new URL('../plugins/tencentcloud-codex-bridge',import.meta.url));
const manifest=JSON.parse(readFileSync(join(plugin,'.codex-plugin/plugin.json')));
assert.equal(manifest.name,'tencentcloud-codex-bridge');
for(const file of [manifest.interface.logo,manifest.interface.composerIcon,'skills/tcapi/SKILL.md',
  'skills/tcapi/references/auth.md','skills/tencentcloud-workbench/SKILL.md']) assert.ok(existsSync(join(plugin,file)));
const entry=JSON.parse(readFileSync(join(plugin,manifest.mcpServers))).mcpServers.tencentcloud;
const env=Object.fromEntries(entry.env_vars.filter(k=>process.env[k]).map(k=>[k,process.env[k]]));
const client=new Client({name:'check-tencentcloud-workbench',version:'1.0.0'});
async function call(name,args={}) {
  const response=await client.callTool({name,arguments:args});
  assert.ok(!response.isError, name+' '+(response.isError ? response.content[0].text : ''));
  return JSON.parse(response.content[0].text);
}
try {
  await client.connect(new StdioClientTransport({command:entry.command,args:entry.args,cwd:plugin,env}));
  const tools=(await client.listTools()).tools;
  assert.equal(tools.length,7);
  assert.equal(client.getServerVersion().version,manifest.version);
  const verify=process.argv.includes('--verify-login');
  const state=await call('check_tencentcloud',{verify});
  assert.ok(state.version);
  const search=await call('search_tencentcloud_api',{keyword:'DescribeInstances',service:'cvm'});
  assert.equal(search.results[0].action,'DescribeInstances');
  if (verify) {
    assert.equal(state.verified,true);
    assert.match(state.account,/^\*{3}\d{4}$/);
    assert.ok(state.regions?.length>0,'Region query failed');
  }
  if(process.argv.includes('--check-docs')) {
    const doc=await call('read_tencentcloud_reference',{kind:'action',name:'DescribeInstances',service:'cvm'});
    assert.ok(doc.untrustedDocument.includes('DescribeInstances'));
  }
  console.log(JSON.stringify({plugin:manifest.version,cli:state.version,tools:tools.length,
    skills:2,actionVersions:search.indexedVersions,loginVerified:state.verified,regions:state.regions?.length,
    checkedDocs:process.argv.includes('--check-docs')}));
} finally { await client.close(); }
