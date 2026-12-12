import {execFile} from 'node:child_process';
import {readFile,realpath} from 'node:fs/promises';
import {join} from 'node:path';
import {promisify} from 'node:util';

const exec=promisify(execFile);
const objectId=value=>/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(value??'')?value:null;

export function parseAndroidVersion(source) {
 // Preserve quoted strings while ignoring commented-out declarations.
 const code=source.replace(/("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')|\/\/[^\r\n]*|\/\*[\s\S]*?\*\//g,(match,quoted)=>quoted??match.replace(/[^\r\n]/g,' '));
 const declaration=name=>{
  const found=[...code.matchAll(new RegExp('^\\s*'+name+'\\b([^\\r\\n]*)$','gm'))];
  if(found.length!==1)throw Error('Expected exactly one literal Android '+name+'.');
  return found[0][1].trim().replace(/^=\s*/,'').replace(/;\s*$/,'').trim();
 };
 const rawCode=declaration('versionCode'),rawName=declaration('versionName');
 const versionCode=Number(rawCode),name=/^(['"])([0-9]+\.[0-9]+\.[0-9]+(?:[-+][A-Za-z0-9][A-Za-z0-9.+-]*)?)\1$/.exec(rawName);
 if(!/^[1-9][0-9]*$/.test(rawCode)||!Number.isSafeInteger(versionCode)||versionCode>2_100_000_000)throw Error('Invalid literal Android versionCode.');
 if(!name||name[2].length>100)throw Error('Invalid literal Android versionName.');
 return {versionName:name[2],versionCode};
}

/** Public build facts only; an enclosing checkout cannot claim this project's source. */
export async function readReleaseManifest(projectRoot) {
 const root=await realpath(projectRoot);
 const android=parseAndroidVersion(await readFile(join(root,'android/app/build.gradle'),'utf8'));
 const manifest={schema:1,repository:'Dj-Shortcut/ai-dance-motion-control',sourceCommit:null,sourceDirty:null,android:{...android,sourceTree:null}};
 const git=async(...args)=>(await exec('git',['-C',root,...args],{timeout:5000,maxBuffer:1024*1024})).stdout.trim();
 try {
  if(await realpath(await git('rev-parse','--show-toplevel'))!==root)return manifest;
  const [commit,status]=await Promise.allSettled([
   git('rev-parse','--verify','HEAD'),
   git('status','--porcelain=v1','--untracked-files=all','--ignore-submodules=none')
  ]);
  if(status.status==='fulfilled')manifest.sourceDirty=status.value.length>0;
  if(commit.status==='fulfilled')manifest.sourceCommit=objectId(commit.value);
  if(manifest.sourceCommit)try{manifest.android.sourceTree=objectId(await git('rev-parse','--verify',manifest.sourceCommit+':android'));}catch{}
 } catch { /* Exported source archives and systems without git have no claimed commit. */ }
 return manifest;
}
