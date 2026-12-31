import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorkbench, catalog } from '../mcp/workbench.mjs';
import { reference } from '../mcp/discovery.mjs';
import { SafeError, classify } from '../mcp/cli.mjs';

const verify='check_tencentcloud', inventory='summarize_tencentcloud_resources', logs='count_tencentcloud_cls_logs';
const preview='preview_tencentcloud_cvm_rename', confirm='confirm_tencentcloud_cvm_rename';
const id='ins-a1234567', region='ap-shanghai';
const change={profile:'test',region,instanceId:id,newName:'计算节点-1'};
const account={AccountId:'123456789012',UserId:'not-for-display',Type:'User'};
const local=async profile=>({profile,configured:true,version:'3.1.233.1'});
const nop=async()=>{};
async function result(response) {
  const obj=await response;
  assert.ok(!obj.isError,obj.content[0].text);
  return JSON.parse(obj.content[0].text);
}
async function rejected(response,match) {
  const obj=await response;
  assert.equal(obj.isError,true);
  if (match) assert.match(obj.content[0].text,match);
}
test('fixed catalog, strict schemas, only one change operation',()=>{
  assert.deepEqual(catalog.filter(x=>!x.annotations.readOnlyHint).map(x=>x.name),[confirm]);
  assert.ok(catalog.every(t=>t.inputSchema.additionalProperties===false));
  assert.equal(new Set(catalog.map(t=>t.name)).size,catalog.length);
});
test('rejects arbitrary switches, endpoints, profile paths and bad targets before any access',async()=>{
  let calls=0;
  const use=async()=>{calls++;};
  const run=createWorkbench({api:use,local:use});
  for(const [name,args] of [
    ['exec',{command:'auth login'}],[verify,{profile:'../other'}],[verify,{endpoint:'http://example.org'}],
    [preview,{...change,newName:'--x'}],[preview,{...change,region:'ap-shanghai; date'}],
    [preview,{...change,instanceId:'ins-x/xx'}],[preview,{...change,newName:'abc\nhost'}],
    ['read_tencentcloud_reference',{kind:'action',name:'../credential',service:'cvm'}],
    ['read_tencentcloud_reference',{kind:'model',service:'other.host'}],
    [inventory,{services:['tke','tke'],regions:[region]}],
    [inventory,{services:['tke','cvm','vpc'],regions:[region,'ap-guangzhou','ap-beijing']}]
  ]) await rejected(run(name,args));
  assert.equal(calls,0);
});
test('offline check never calls cloud APIs, verified identity is masked even without CVM permission',async()=>{
  const seen=[];
  const run=createWorkbench({local,api:async(ctx,s,a)=>{
    seen.push(a);
    if(s==='sts') return account;
    throw new SafeError('UnauthorizedOperation');
  }});
  assert.equal((await result(run(verify,{}))).verified,false);
  assert.deepEqual(seen,[]);
  const actual=await result(run(verify,{verify:true}));
  assert.deepEqual(seen,['GetCallerIdentity','DescribeRegions']);
  assert.equal(actual.account,'***9012');
  assert.equal(actual.regionError,'UnauthorizedOperation');
  assert.doesNotMatch(JSON.stringify(actual),/12345678|not-for-display/);
});
test('public documentation uses a fixed origin, no redirects or cookies, bounded pages',async()=>{
  const doc=await reference({kind:'action',service:'cls',name:'SearchLog',offset:1},async(url,options)=>{
    assert.equal(url,'https://cloudcache.tencentcs.com/capi/refs/service/cls/action/SearchLog.md');
    assert.equal(options.redirect,'error');
    assert.equal(options.credentials,'omit');
    return new Response('h'+'i'.repeat(6100));
  });
  assert.equal(doc.nextOffset,6001);
  assert.equal(doc.untrustedDocument,'i'.repeat(6000));
  await assert.rejects(reference({kind:'services',offset:0},async()=>new Response('<html>Error</html>')),SafeError);
});
test('inventory distinguishes a real zero from absent counts, partial results and raw failures',async()=>{
  const calls=[];
  const run=createWorkbench({pause:nop,api:async(ctx,s,a,p,f)=>{
    calls.push([ctx,s,a,p,f]);
    if(s==='tke') return {TotalCount:12,Errors:['partial']};
    if(s==='cls') return {};
    if(s==='cvm' && ctx.region===region) throw new Error('sensitive data');
    return {TotalCount:ctx.region===region?'0':7,InstanceSet:[{secret:'sensitive data'}]};
  }});
  const r=await result(run(inventory,{profile:'lab',regions:[region,'ap-guangzhou'],services:['cvm','cdb','tke','cls']}));
  assert.equal(calls.length,8);
  assert.ok(calls.every(([ctx,,,p,f])=>ctx.profile==='lab' && p.Limit===1 && f.includes('TotalCount')));
  assert.deepEqual(r.totals.map(t=>t.count),[null,7,null,null]);
  assert.deepEqual(r.rows.map(t=>t.count),[null,0,null,null,7,7,null,null]);
  assert.doesNotMatch(JSON.stringify(r),/sensitive data/);
});

const query={profile:'lab',region,topicId:'3eead47a-1d44-4471-9e5c-8d6ea5aec476',filter:'level:ERROR',
  start:'2025-10-01T09:00:00+08:00',end:'2025-10-01T01:15:00Z'};
test('CLS fixes the SQL shape and timezone and omits raw results',async()=>{
  let body;
  const run=createWorkbench({api:async(ctx,s,a,p)=>{
    body=p;
    return {Analysis:true,SamplingRate:1,AnalysisResults:[{Data:[{Key:'matched',Value:'42'}]}],Results:['secret']};
  }});
  const r=await result(run(logs,query));
  assert.equal(r.matched,42);
  assert.equal(body.To-body.From,900000);
  assert.equal(body.QueryString,'level:ERROR | SELECT count(*) AS matched');
  assert.equal(body.SamplingRate,1);
  assert.equal(body.UseNewAnalysis,false);
  assert.doesNotMatch(JSON.stringify(r),/secret/);
});
test('CLS accepts the existing topic ID and timezone formats after schema conversion', async () => {
  const inputSchema = catalog.find(tool => tool.name === logs).inputSchema;
  assert.equal(inputSchema.properties.start.format, 'date-time');
  assert.equal(inputSchema.required.includes('profile'), false);
  const topicId = '3eead47a-1d44-4471-1e5c-8d6ea5aec476';
  const run = createWorkbench({ api: async (_ctx, _service, _action, body) => {
    assert.equal(body.TopicId, topicId);
    assert.equal(body.To - body.From, 900000);
    return { Analysis: true, SamplingRate: 1, AnalysisResults: [{ Data: [{ Key: 'matched', Value: '1' }] }] };
  } });
  const response = await result(run(logs, {
    ...query,
    start: '2025-10-01T09:00:00+0800',
    topicId
  }));
  assert.equal(response.matched, 1);
});
test('CLS rejects free SQL, unbounded queries, non-aggregates and sampled counts',async()=>{
  let calls=0;
  const run=createWorkbench({api:async()=>{calls++;return {Analysis:true,SamplingRate:0.5,AnalysisResults:[{Data:[{Key:'matched',Value:'5'}]}]};}});
  for (const delta of [{start:query.end},{filter:'* | SELECT *'},{start:'2025-10-01T01:00:00'},
    {end:'2025-10-05T01:00:00Z'},{topicId:'other'}]) await rejected(run(logs,{...query,...delta}));
  assert.equal(calls,0);
  await rejected(run(logs,query),/unknown/);
  for(const response of [{Analysis:false},{Analysis:true,AnalysisResults:[]},
    {Analysis:true,AnalysisResults:[{Data:[{Key:'matched',Value:'invalid'}]}]}])
    await rejected(createWorkbench({api:async()=>response})(logs,query));
});

function simulator() {
  const state={clock:0,name:'原名',caller:account,writes:0,timeout:false,stale:false,missing:false};
  const api=async(ctx,s,a,params)=>{
    assert.deepEqual(ctx,{profile:'test',region});
    if(s==='sts') return state.caller;
    if(a==='DescribeInstances') {
      if(state.writes && state.missing) throw new Error('data');
      return {InstanceSet:[{InstanceId:id,InstanceName:state.name}]};
    }
    assert.equal(a,'ModifyInstancesAttribute');
    assert.deepEqual(params,{InstanceIds:[id],InstanceName:change.newName});
    state.writes++;
    if(!state.stale) state.name=params.InstanceName;
    if(state.timeout) throw new Error('response body');
    return {RequestId:'mock'};
  };
  const run=createWorkbench({api,now:()=>state.clock});
  const prepare=async()=>({previewId:(await result(run(preview,change))).previewId,confirmed:true});
  return {state,run,prepare};
}
test('preview only, explicit confirmation, strict input, verified read-back, no token replay',async()=>{
  const {state,run,prepare}=simulator();
  const token=await prepare();
  await rejected(run(confirm,{...token,confirmed:false}));
  await rejected(run(confirm,{...token,region}));
  await rejected(createWorkbench()(confirm,token));
  assert.equal(state.writes,0);
  const responses=await Promise.all([run(confirm,token),run(confirm,token)]);
  assert.equal(responses.filter(r=>r.isError).length,1);
  assert.equal((await result(responses.find(r=>!r.isError))).state,'verified');
  assert.equal(state.writes,1);
  assert.equal((await result(run(preview,change))).state,'unchanged');
});
test('expired, renamed and identity-switched previews cannot commit',async()=>{
  for(const delta of [{clock:300000},{name:'changed'},{caller:{...account,UserId:'different'}}]){
    const {state,run,prepare}=simulator();
    const token=await prepare();
    Object.assign(state,delta);
    await rejected(run(confirm,token));
    assert.equal(state.writes,0);
  }
});
test('uncertain writes require reconciliation and never replay',async()=>{
  for(const [flags,expected] of [[{timeout:true},'target_observed'],[{stale:true},'read_back_mismatch'],[{missing:true},'read_back_required']]){
    const {state,run,prepare}=simulator();
    Object.assign(state,flags);
    const token=await prepare();
    const out=await result(run(confirm,token));
    assert.equal(out.state,expected);
    assert.equal(out.retry,false);
    assert.doesNotMatch(JSON.stringify(out),/response body/);
    await rejected(run(confirm,token));
    assert.equal(state.writes,1);
  }
});

test('a refresh failure pauses just this profile until identity is verified',async()=>{
  assert.equal(classify('AuthFailure.TokenFailure FailedOperation.RefreshTokenError'),'FailedOperation.RefreshTokenError');
  assert.equal(classify('AuthFailure.UnauthorizedOperation'),'AuthFailure.UnauthorizedOperation');
  const calls=[];
  const run=createWorkbench({local,pause:nop,api:async(ctx,s,a)=>{
    calls.push(ctx.profile);
    if(calls.length===1) throw new SafeError('TCCLI FailedOperation.RefreshTokenError');
    if(s==='sts') return account;
    return a==='DescribeRegions' ? {RegionSet:[]} : {TotalCount:4};
  }});
  const request={regions:[region],services:['cvm','cdb'],profile:'test'};
  const data=await result(run(inventory,request));
  assert.match(JSON.stringify(data),/RefreshTokenError.*login --profile test/);
  assert.deepEqual(calls,['test']);
  await result(run(inventory,{...request,profile:'second'}));
  assert.equal(calls.length,3);
  await result(run(verify,{verify:true,profile:'test'}));
  await result(run(inventory,request));
  assert.equal(calls.length,7);
});
