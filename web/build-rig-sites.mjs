import {EXAMPLE_ASSETS} from './public-brand-assets.mjs';
import {FACE_STATIC_ASSETS} from './face-static-assets.mjs';
import {readReleaseManifest} from './release-manifest.mjs';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {parseArgs} from 'node:util';
import {build} from 'esbuild';
import {createHash} from 'node:crypto';
const root=fileURLToPath(new URL('./',import.meta.url));
const {values}=parseArgs({options:{'out-dir':{type:'string'},'project-id':{type:'string'}},allowPositionals:false});
const output=resolve(values['out-dir']??join(root,'dist/site'));
if(output===root)throw Error('Choose a separate build output directory.');
if(values['project-id']&&!/^appgprj_[A-Za-z0-9]{20,80}$/.test(values['project-id']))throw Error('Invalid optional Site project ID.');
const releaseManifest=await readReleaseManifest(resolve(root,'..'));
// Build in memory: source bundles and sibling checkouts are never overwritten.
const browser=await build({entryPoints:[join(root,'frontend/multiuser/native-site-boot.mjs')],bundle:true,format:'iife',platform:'browser',target:'es2022',write:false,logLevel:'silent'});
const googlePlay=await build({entryPoints:[join(root,'frontend/multiuser/google-play-payments.mjs')],bundle:true,format:'iife',platform:'browser',target:'es2022',write:false,logLevel:'silent'});
const security=await build({entryPoints:[join(root,'frontend/multiuser/owner-security-client.mjs')],bundle:true,format:'iife',platform:'browser',target:'es2022',write:false,logLevel:'silent'});
const customerSecurity=await build({entryPoints:[join(root,'frontend/multiuser/customer-security-client.mjs')],bundle:true,format:'iife',platform:'browser',target:'es2022',write:false,logLevel:'silent'});
const accountDeletion=await build({entryPoints:[join(root,'frontend/multiuser/account-deletion-page.mjs')],bundle:true,format:'iife',platform:'browser',target:'es2022',write:false,logLevel:'silent'});
const cleanup=await build({entryPoints:[join(root,'frontend/multiuser/cleanup-client.mjs')],bundle:true,format:'esm',platform:'browser',target:'es2022',write:false,logLevel:'silent',legalComments:'eof'});
const faceCheck=await build({entryPoints:[join(root,'frontend/multiuser/swap-face-check.mjs')],bundle:true,format:'esm',platform:'browser',target:'es2022',write:false,logLevel:'silent',legalComments:'eof'});
const faceWorker=await build({entryPoints:[join(root,'frontend/multiuser/swap-face-worker.mjs')],bundle:true,format:'iife',platform:'browser',target:'es2022',write:false,logLevel:'silent',legalComments:'eof'});
const names=['index.html','style.css','media.js','app.js','flow.js','payments.js','generation-ui.js','owner-administration.js','finance.js','screen-recording-crop.mjs','cleanup-contract.mjs','cleanup-status.css','cleanup-overlay-editor.css','rig-filters.mjs','rig-filter-gallery.mjs'];
const files=Object.fromEntries(await Promise.all(names.map(async name=>[`/multiuser/${name}`,await readFile(join(root,'frontend/multiuser',name),'utf8')])));
files['/rig-release.json']=JSON.stringify(releaseManifest)+'\n';
files['/multiuser/swap-face-check.mjs']=faceCheck.outputFiles[0].text;
files['/multiuser/swap-face-worker.js']=faceWorker.outputFiles[0].text;
for(const [path,config]of Object.entries(FACE_STATIC_ASSETS)){
 const bytes=await readFile(join(root,'vendor/face/v1',config.name));
 if(!bytes.length||bytes.length>config.max)throw Error('Unexpected face detection asset size: '+config.name);
 files[path]={kind:'public-face-asset',base64:bytes.toString('base64')};
}
const branding={'/favicon.ico':'favicon.ico','/favicon.svg':'favicon.svg','/apple-touch-icon.png':'apple-touch-icon.png','/social/rig-share-v1.png':'rig-share-v1.png'};
for(const [path,name]of Object.entries(branding))files[path]={kind:'public-brand-asset',base64:(await readFile(join(root,'branding',name))).toString('base64')};
for(const path of Object.keys(EXAMPLE_ASSETS))files[path]={kind:'public-brand-asset',base64:(await readFile(new URL('.'+path,import.meta.url))).toString('base64')};
// OCR is self hosted and pinned; no CDN, external worker or runtime dependency.
for(const [name,version]of [['mediabunny','1.65.2'],['tesseract.js','7.0.0'],['tesseract.js-core','7.0.0']]){
 const manifest=JSON.parse(await readFile(join(root,'node_modules',name,'package.json'),'utf8'));
 if(manifest.version!==version)throw Error('Unexpected cleanup dependency: '+name);
}
const ocr={
 'worker.min.js':await readFile(join(root,'node_modules/tesseract.js/dist/worker.min.js')),
 'eng-best-int/eng.traineddata.gz':await readFile(join(root,'vendor/ocr/v7/eng.traineddata.gz'))
};
for(const variant of ['','-simd','-relaxedsimd']){
 const name='tesseract-core'+variant+'-lstm';
 // Tesseract chooses this fixed alias. The original small loader requests its
 // binary next to the worker. Both files are unmodified upstream bytes, avoiding nested
 // base64 of the larger self-contained upstream loader.
 ocr['core/'+name+'.wasm.js']=await readFile(join(root,'node_modules/tesseract.js-core',name+'.js'));
 ocr[name+'.wasm']=await readFile(join(root,'node_modules/tesseract.js-core',name+'.wasm'));
}
for(const [name,expected]of [['worker.min.js','576b7df7e3393e137e51849357c9adb53fe7ac1bb69bfa06cf3d61520f182c6d'],['eng-best-int/eng.traineddata.gz','4134b1377ebbc95404e581d9d0dc8b5b7e9c4c75a13a62ea897d27971de2ef24']])if(createHash('sha256').update(ocr[name]).digest('hex')!==expected)throw Error('Cleanup software integrity mismatch: '+name);
let notice='RIG local cleanup software notices\n\nMediabunny 1.65.2 - MPL-2.0\nSource: https://github.com/Vanilagy/mediabunny/tree/v1.65.2\nBundled without source changes.\n\n';
for(const name of ['mediabunny','tesseract.js','tesseract.js-core'])notice+=name+'\n'+await readFile(join(root,'node_modules',name,name==='tesseract.js'?'LICENSE.md':'LICENSE'),'utf8')+'\n\n';
notice+='English recognition data: https://tessdata.projectnaptha.com/4.0.0_best_int/eng.traineddata.gz\nApache-2.0; license reproduced above.\n';
ocr['NOTICE.txt']=Buffer.from(notice);
for(const [name,bytes]of Object.entries(ocr))files['/multiuser/ocr/v7/'+name]={kind:'public-cleanup-asset',base64:bytes.toString('base64')};
files['/multiuser/index.html']=files['/multiuser/index.html']
 .replace(/<button\b(?=[^>]*\bid="authLogin")[^>]*>\s*Inloggen met Google\s*<\/button>/,'<a id="authLogin" class="auth-login" href="/signin-with-chatgpt?return_to=%2F" target="_top" hidden>Aanmelden</a>')
 .replace(/<button\b(?=[^>]*\bid="authLogout")[^>]*>\s*Afmelden\s*<\/button>/,'<a id="authLogout" class="account auth-logout" href="/signout-with-chatgpt?return_to=%2F" target="_top" hidden>Afmelden</a>');
if(files['/multiuser/index.html'].includes('Inloggen met Google'))throw Error('Native sign-in replacement failed.');
// A distinct server-rendered entry, not a URL/UA-triggered checkout switch.
files['/android/index.html']=files['/multiuser/index.html']
 .replace('<head>','<head><meta name="rig-app-channel" content="google-play"><link rel="manifest" href="/android/manifest.webmanifest">')
 .replace('href="/signin-with-chatgpt?return_to=%2F"','href="/signin-with-chatgpt?return_to=%2Fandroid%2F"')
 .replace('href="/signout-with-chatgpt?return_to=%2F"','href="/signout-with-chatgpt?return_to=%2Fandroid%2F"')
 .replace(/(<small id="videoAvailabilityNote">)[\s\S]*?(<\/small>)/,'$1Je ziet de prijs vóór je bevestigt.$2')
 .replace(/(<p id="creditsMessage"[^>]*>)[\s\S]*?(<\/p>)/,'$1Je tegoed wordt gecontroleerd…$2')
 .replace(/(<button id="resumePayment"[^>]*>)[\s\S]*?(<\/button>)/,'$1$2');
if(!files['/android/index.html'].includes('<meta name="rig-app-channel" content="google-play">'))throw Error('Android channel entry missing.');
files['/auth/link-proof.js']=(await build({entryPoints:[join(root,'frontend/multiuser/social-link-proof.mjs')],bundle:true,format:'iife',platform:'browser',target:'es2022',write:false})).outputFiles[0].text;
files['/auth/signout-cleanup.js']=(await build({entryPoints:[join(root,'frontend/multiuser/social-signout-cleanup.mjs')],bundle:true,format:'iife',platform:'browser',target:'es2022',write:false})).outputFiles[0].text;
files['/multiuser/auth-bundle.js']=browser.outputFiles[0].text;
files['/multiuser/google-play-payments.js']=googlePlay.outputFiles[0].text;
files['/multiuser/owner-security.js']=security.outputFiles[0].text;
files['/multiuser/customer-security.js']=customerSecurity.outputFiles[0].text;
files['/multiuser/account-deletion.js']=accountDeletion.outputFiles[0].text;
files['/multiuser/cleanup-client.js']=cleanup.outputFiles[0].text;
await mkdir(join(output,'dist/server'),{recursive:true});
await mkdir(join(output,'.openai'),{recursive:true});
await build({entryPoints:[join(root,'rig-sites-app.mjs')],bundle:true,format:'esm',platform:'browser',target:'es2022',outfile:join(output,'dist/server/index.js'),logLevel:'silent',plugins:[{
 name:'current-rig-ui',setup(builder){
  builder.onResolve({filter:/^\.\/rig-sites-ui-bundle\.mjs$/},()=>({path:'rig-ui',namespace:'rig-ui'}));
  builder.onLoad({filter:/.*/,namespace:'rig-ui'},()=>({contents:'export default '+JSON.stringify(files)+';',loader:'js'}));
 }
}]});
const hosting={capabilities:['mcp'],...(values['project-id']?{project_id:values['project-id']}:{})};
await writeFile(join(output,'.openai/hosting.json'),JSON.stringify(hosting,null,2)+'\n');
console.log('Built RIG Site locally. No deployment or credentials used.');
