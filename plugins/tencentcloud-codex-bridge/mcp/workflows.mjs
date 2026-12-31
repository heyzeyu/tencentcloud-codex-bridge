import { randomUUID } from 'node:crypto';
import { request, status, fail, safeMessage } from './cli.mjs';

export const products = {
  cvm:'DescribeInstances', lighthouse:'DescribeInstances', cdb:'DescribeDBInstances',
  redis:'DescribeInstances', tke:'DescribeClusters', vpc:'DescribeVpcs',
  clb:'DescribeLoadBalancers', cls:'DescribeTopics'
};
const idFilter = '{AccountId:AccountId,PrincipalId:PrincipalId,UserId:UserId,Arn:Arn,Type:Type}';
const instanceFilter = '{InstanceSet:InstanceSet[].{InstanceId:InstanceId,InstanceName:InstanceName}}';
const countFilter = '{TotalCount:TotalCount,Errors:Errors}';
const logFilter = '{Analysis:Analysis,SamplingRate:SamplingRate,AnalysisResults:AnalysisResults}';
const mask = value => '***'+String(value).slice(-4);
const delay = ms => new Promise(resolve=>setTimeout(resolve,ms));

function integer(value) {
  if (typeof value==='string' && /^\d+$/.test(value)) value=Number(value);
  if (!Number.isSafeInteger(value) || value<0) fail('Missing or invalid count. Result unknown.');
  return value;
}

async function identity(api,ctx) {
  const r=await api(ctx,'sts','GetCallerIdentity',{},idFilter);
  const account=String(r.AccountId??'');
  const principal=r.PrincipalId||r.UserId||r.Arn;
  if (!/^\d{5,24}$/.test(account) || !principal) fail('Unverified identity.');
  return {account:mask(account),
    kind:/^[A-Za-z_-]{1,40}$/.test(r.Type) ? r.Type : 'unknown',
    binding:JSON.stringify([account,principal,r.Arn,r.UserId])};
}

async function instance(api,ctx,id) {
  const r=await api(ctx,'cvm','DescribeInstances',{InstanceIds:[id]},instanceFilter);
  if (!Array.isArray(r.InstanceSet) || r.InstanceSet.length!==1 ||
      r.InstanceSet[0].InstanceId!==id || typeof r.InstanceSet[0].InstanceName!=='string')
    fail('Cannot uniquely verify the CVM instance.');
  return r.InstanceSet[0].InstanceName;
}

export function workflows({api:invoke=request,local=status,now=Date.now,pause=delay}={}) {
  // A failed refresh affects this profile across regions. Explicit identity
  // verification remains available immediately after the user signs in again.
  const loginFailures = new Map();
  async function api(ctx,service,action,...args) {
    const { profile }=ctx;
    const checking=service==='sts' && action==='GetCallerIdentity';
    const blocked=loginFailures.get(profile);
    if (blocked && blocked.until>now() && !checking) fail(blocked.reason);
    if (blocked && blocked.until<=now()) loginFailures.delete(profile);
    try {
      const result=await invoke(ctx,service,action,...args);
      if (checking) loginFailures.delete(profile);
      return result;
    } catch (error) {
      const message=safeMessage(error);
      if (!/^TCCLI (FailedOperation\.RefreshTokenError|AuthFailure\.TokenFailure|LoginRequired)$/.test(message)) throw error;
      const reason=message+'. LoginRequired. Run tccli auth login --profile '+profile+
        ', then check_tencentcloud with verify=true for that profile. Resource permissions remain unverified.';
      loginFailures.set(profile,{until:now()+60000,reason});
      fail(reason);
    }
  }
  const pending = new Map();
  function expire() {
    for (const [key,v] of pending) if (v.expires<=now()) pending.delete(key);
  }
  return {
    async check({profile,verify,region}) {
      const state=await local(profile);
      if (!verify || !state.version || !state.configured) return {...state,verified:false};
      const ctx={profile,region};
      const {account,kind}=await identity(api,ctx);
      const verified={...state,verified:true,account,kind};
      try {
        const r=await api(ctx,'cvm','DescribeRegions',{},'{RegionSet:RegionSet[].{Region:Region,RegionState:RegionState}}');
        if (!Array.isArray(r.RegionSet)) fail('Invalid region response.');
        verified.regions=r.RegionSet.map(row=>({
          region:row.Region,state:row.RegionState
        })).filter(x=>/^[a-z]+-[a-z0-9-]+$/.test(x.region) && /^[A-Za-z0-9_-]*$/.test(x.state??''));
      } catch (e) { verified.regionError=safeMessage(e); }
      return verified;
    },

    async inventory({profile,regions,services}) {
      // A limit-one read uses the provider's total, never the length of the first page.
      const rows=[];
      for (const region of regions) {
        for (const service of services) {
          if (rows.length && !(loginFailures.get(profile)?.until > now())) await pause(160);
          const row={region,service};
          try {
            const data=await api({profile,region}, service,products[service],{Limit:1},countFilter);
            if (data.Errors && (!Array.isArray(data.Errors) || data.Errors.length)) fail('Partial service response.');
            row.count=integer(data.TotalCount);
          } catch (e) {
            row.count=null;
            row.error=safeMessage(e);
          }
          rows.push(row);
        }
      }
      const totals=services.map(service=>{
        const group=rows.filter(x=>x.service===service);
        const complete=group.every(x=>x.count!==null);
        return {service,complete,count:complete?integer(group.reduce((sum,x)=>sum+x.count,0)):null};
      });
      return {profile,rows,totals};
    },

    async logs({profile,region,topicId,start,end,filter}) {
      const from=Date.parse(start),to=Date.parse(end);
      if (!Number.isFinite(from) || !Number.isFinite(to) || from>=to ||
          to-from>86400000 || to>now()+1000) fail('Choose a past interval of at most 24 hours.');
      // Only a fixed aggregate goes to CLS. Do not accept raw SQL or return Results.
      const result=await api({profile,region},'cls','SearchLog',{
        TopicId:topicId, From:from, To:to, QuerySyntax:1,
        QueryString:filter+' | SELECT count(*) AS matched', SamplingRate:1, UseNewAnalysis:false
      },logFilter);
      if (result.Analysis!==true || result.AnalysisResults?.length!==1 ||
          (result.SamplingRate!=null && Number(result.SamplingRate)!==1))
        fail('Missing, ambiguous or sampled CLS aggregate. Count unknown.');
      const fields=result.AnalysisResults[0].Data;
      if (!Array.isArray(fields) || fields.length!==1 || fields[0].Key!=='matched')
        fail('Invalid aggregate column. Count unknown.');
      return {profile,region,topicId,startInclusive:new Date(from).toISOString(),
        endExclusive:new Date(to).toISOString(),filter,matched:integer(fields[0].Value),
        sampleRateReported:result.SamplingRate??null};
    },

    async preview({profile,region,instanceId,newName}) {
      const ctx={profile,region};
      const caller=await identity(api,ctx);
      const before=await instance(api,ctx,instanceId);
      const summary={...ctx,account:caller.account,instanceId,before,newName};
      if (before===newName) return {...summary,state:'unchanged'};
      expire();
      if (pending.size>=32) fail('Too many pending previews. Wait for expiry.');
      const previewId=randomUUID(),expires=now()+300000;
      pending.set(previewId,{ctx,instanceId,before,newName,binding:caller.binding,expires});
      return {...summary,state:'preview',previewId,expiresAt:new Date(expires).toISOString(),
        effect:'Change only the CVM display name. No hostname or power change.'};
    },

    async confirm({previewId}) {
      expire();
      const plan=pending.get(previewId);
      if (!plan) fail('Preview expired, already consumed or from another session.');
      // Consume synchronously before any await. A timeout must never replay a write.
      pending.delete(previewId);
      const {ctx,instanceId,before,newName,binding,expires}=plan;
      const caller=await identity(api,ctx);
      if (caller.binding!==binding) fail('Profile identity changed. Preview again.');
      if (await instance(api,ctx,instanceId)!==before) fail('Instance name changed. Preview again.');
      if (now()>=expires) fail('Preview expired.');
      const outcome={...ctx,instanceId,newName,retry:false};
      let acknowledged=false;
      try {
        const result=await api(ctx,'cvm','ModifyInstancesAttribute',{InstanceIds:[instanceId],InstanceName:newName},'{RequestId:RequestId}');
        acknowledged=typeof result.RequestId==='string' && !!result.RequestId;
      } catch (e) { outcome.writeDiagnostic=safeMessage(e); }
      try {
        const current=await identity(api,ctx);
        if (current.binding!==binding) fail('Profile identity changed.');
        const matches=(await instance(api,ctx,instanceId))===newName;
        return {...outcome,acknowledged,state:matches ? (acknowledged?'verified':'target_observed') : 'read_back_mismatch'};
      } catch (e) {
        return {...outcome,acknowledged,state:'read_back_required',readDiagnostic:safeMessage(e)};
      }
    }
  };
}
