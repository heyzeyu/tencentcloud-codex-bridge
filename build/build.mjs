import {build} from 'esbuild';
import {readFileSync, writeFileSync, readdirSync, mkdirSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
process.chdir(fileURLToPath(new URL('.', import.meta.url)));
const vendor='../plugins/tencentcloud-codex-bridge/vendor';
const outdir=vendor+'/dist';
mkdirSync(outdir,{recursive:true});
const {metafile,outputFiles}=await build({
  entryPoints:['tools.mjs'], bundle:true, platform:'node', format:'esm', splitting:false,
  target:'node20', outExtension:{'.js':'.mjs'}, outdir, metafile:true, write:false,
  legalComments:'inline', minifyWhitespace:true,
  banner:{js:'import {createRequire as bundleRequire} from "node:module";const require=bundleRequire(import.meta.url);'}
});
const pkgs=new Set(Object.keys(metafile.inputs).filter(f=>f.startsWith('node_modules/'))
  .map(file=>file.match(/^(.+node_modules\/(?:@[^/]+\/)?[^/]+|node_modules\/(?:@[^/]+\/)?[^/]+)\//)[1]));
const notices=[];
for(const path of [...pkgs].sort()){
  const meta=JSON.parse(readFileSync(path+'/package.json','utf8'));
  const license=readdirSync(path).find(f=>/^(licen[sc]e|copying)(\.(txt|md))?$/i.test(f));
  const text = license ? readFileSync(path+'/'+license,'utf8') :
    readFileSync(path+'/README.md','utf8').match(/Copyright \(c\)[\s\S]*?DEALINGS IN THE SOFTWARE\./)?.[0];
  if(!text) throw new Error('Missing license in '+path);
  notices.push(meta.name+' '+meta.version+' ('+meta.license+')\n'+text);
}
writeFileSync(vendor+'/THIRD_PARTY_NOTICES.txt',notices.join('\n\n---------\n\n'));
for(const file of outputFiles) writeFileSync(file.path,file.contents);
console.log('Built MCP runtime, included licenses for',pkgs.size,'packages.');
