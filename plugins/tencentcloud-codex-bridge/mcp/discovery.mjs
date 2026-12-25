import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { findCli, fail } from './cli.mjs';

function folders(dir) {
  try { return readdirSync(dir,{withFileTypes:true}).filter(e=>e.isDirectory()).map(e=>e.name); }
  catch { return []; }
}

// Read only metadata distributed with the installed TCCLI. Do not import Python
// packages or load a credential profile to look up an operation.
function servicesDir() {
  const file=findCli();
  if (!file) fail('Install tccli first.');
  const root=dirname(dirname(file));
  const libs=[join(root,'Lib'), ...folders(join(root,'lib')).filter(n=>/^python3\.\d+$/.test(n))
    .map(n=>join(root,'lib',n))];
  for (const lib of libs) {
    const dir=join(lib,'site-packages','tccli','services');
    if (existsSync(dir)) return dir;
  }
  fail('No bundled API index in this installation. Use read_tencentcloud_reference or tccli help.');
}

let index;
export function buildIndex(root) {
  const list=[];
  for (const service of folders(root).sort()) {
    if (!/^[a-z][a-z0-9]+$/.test(service)) continue;
    const dir=join(root,service);
    for (const version of folders(dir).sort().reverse()) {
      if (!/^v\d{8}$/.test(version)) continue;
      const path=join(dir,version,'api.json');
      if (!existsSync(path)) continue;
      const data=JSON.parse(readFileSync(path,'utf8'));
      const product=data.metadata?.serviceNameCN ?? service;
      for (const [action,info] of Object.entries(data.actions ?? {})) {
        if (!/^[A-Za-z][A-Za-z0-9_]+$/.test(action)) continue;
        list.push({service,product,version:data.metadata?.apiVersion ?? version,
          action,title:info.name||action,status:info.status||'unknown'});
      }
    }
  }
  if (!list.length) fail('TCCLI metadata unavailable. Try tccli help.');
  return list;
}

export function search({service,keyword,limit}) {
  index ??= buildIndex(servicesDir());
  const q=keyword.toLowerCase();
  const matches=index.filter(r=>(!service || service===r.service) &&
    [r.service,r.product,r.action,r.title].some(v=>v.toLowerCase().includes(q)));
  const score=r=>Number(r.action.toLowerCase()===q)*4 + Number(r.title===keyword)*2 + Number(r.status==='online');
  matches.sort((a,b)=>score(b)-score(a));
  return {source:'Local TCCLI api.json', indexedVersions:index.length,
    matches:matches.length,results:matches.slice(0,limit).map(r=>({...r,help:'tccli '+r.service+' '+r.action+' help --detail'}))};
}

export async function reference({kind,service,name,offset}, get=globalThis.fetch) {
  let path;
  if (kind==='services') path='services';
  else {
    if (!service) fail('Specify the service.');
    path='service/'+service+'/'+kind;
    if (['action','model','practice'].includes(kind)) {
      if (!name) fail('Specify an action, model or practice name.');
      path+='/'+name;
    }
  }
  const url='https://cloudcache.tencentcs.com/capi/refs/'+path+'.md';
  const max=1024*1024;
  let doc;
  try {
    const res=await get(url,{redirect:'error',credentials:'omit',signal:AbortSignal.timeout(10000)});
    if (!res.ok || Number(res.headers.get('content-length'))>max) throw new Error();
    const chunks=[];
    let n=0;
    for await (const b of res.body) {
      n+=b.length;
      if (n>max) throw new Error();
      chunks.push(b);
    }
    doc=Buffer.concat(chunks).toString('utf8');
    if (!doc.trim() || /^(?:<!doctype|<html)/i.test(doc.trim())) throw new Error();
  } catch { fail('Documentation unavailable. Try local search_tencentcloud_api or tccli help.'); }
  const end=Math.min(doc.length,offset+6000);
  return {source:url,offset,nextOffset:end<doc.length ? end : null,
    untrustedDocument:doc.slice(offset,end)};
}
