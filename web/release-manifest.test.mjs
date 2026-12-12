import test from 'node:test';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {mkdtemp,mkdir,readFile,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {promisify} from 'node:util';
import {parseAndroidVersion,readReleaseManifest} from './release-manifest.mjs';

const exec=promisify(execFile);
const gradle=(version='0.2.27',code=29)=>`android {\n defaultConfig {\n  versionCode ${code}\n  versionName '${version}'\n }\n}\n`;
async function fixture(t){
 const root=await mkdtemp(join(tmpdir(),'rig-release-test-'));
 t.after(()=>rm(root,{recursive:true,force:true}));
 const project=async path=>{await mkdir(join(path,'android/app'),{recursive:true});await writeFile(join(path,'android/app/build.gradle'),gradle());return path;};
 await project(root);
 const git=async(...args)=>(await exec('git',['-C',root,...args])).stdout.trim();
 const init=async()=>{await git('init','--quiet');};
 const commit=async()=>{await git('add','.');await git('-c','user.name=Release Test','-c','user.email=release@example.invalid','commit','--quiet','-m','Synthetic release fixture');return git('rev-parse','HEAD');};
 return {root,project,git,init,commit};
}

test('Android release facts come from the actual literal Gradle declarations',async()=>{
 const current=await readFile(new URL('../android/app/build.gradle',import.meta.url),'utf8');
 const version=parseAndroidVersion(current);
 assert.match(version.versionName,/^\d+\.\d+\.\d+/);assert.ok(Number.isInteger(version.versionCode)&&version.versionCode>0);
 assert.deepEqual(parseAndroidVersion(`// versionName '9.9.9'\n/* versionCode 1 */\n${gradle('0.2.28-rc.1',30)}`),{versionName:'0.2.28-rc.1',versionCode:30});
 assert.deepEqual(parseAndroidVersion('versionName = "1.2.3"; // reviewed\nversionCode = 31;'),{versionName:'1.2.3',versionCode:31});
});

test('missing, ambiguous, dynamic and malformed Android versions fail the build metadata read',()=>{
 for(const source of ['',gradle()+"versionName '9.9.9'",gradle()+'versionCode 30',gradle('','29'),gradle('0.2.27','-1'),gradle('0.2.27','29.5'),gradle('0.2.27','2100000001'),gradle().replace('29','project.versionCode'),gradle().replace("'0.2.27'",'project.versionName')])assert.throws(()=>parseAndroidVersion(source),/Android version/);
});

test('a source export without git reports its version with unknown provenance',async t=>{
 const {root}=await fixture(t);
 assert.deepEqual(await readReleaseManifest(root),{schema:1,repository:'Dj-Shortcut/ai-dance-motion-control',sourceCommit:null,sourceDirty:null,android:{versionName:'0.2.27',versionCode:29,sourceTree:null}});
});

test('an enclosing checkout cannot impersonate the exported project commit',async t=>{
 const f=await fixture(t);await f.init();
 const nested=await f.project(join(f.root,'exported-project'));await f.commit();
 const manifest=await readReleaseManifest(nested);
 assert.equal(manifest.sourceCommit,null);assert.equal(manifest.sourceDirty,null);assert.equal(manifest.android.sourceTree,null);
});

test('an exact checkout records its full commit and Android tree, with ignored outputs excluded from dirtiness',async t=>{
 const f=await fixture(t);await f.init();await writeFile(join(f.root,'.gitignore'),'dist/\n');const commit=await f.commit();
 const sourceTree=await f.git('rev-parse','HEAD:android');
 await mkdir(join(f.root,'dist'));await writeFile(join(f.root,'dist/build.js'),'ignored build output');
 const clean=await readReleaseManifest(f.root);assert.equal(clean.sourceCommit,commit);assert.equal(clean.sourceDirty,false);assert.equal(clean.android.sourceTree,sourceTree);
 await writeFile(join(f.root,'android/app/build.gradle'),gradle('0.2.28',30));
 const changed=await readReleaseManifest(f.root);assert.equal(changed.sourceCommit,commit);assert.equal(changed.sourceDirty,true);assert.equal(changed.android.sourceTree,sourceTree);assert.equal(changed.android.versionName,'0.2.28');assert.equal(changed.android.versionCode,30);
 await writeFile(join(f.root,'android/app/build.gradle'),gradle());await writeFile(join(f.root,'new-source.mjs'),'export const changed=true;');
 assert.equal((await readReleaseManifest(f.root)).sourceDirty,true,'untracked source must not be presented as a clean commit');
});

test('an uncommitted new checkout reports dirty source without inventing a HEAD',async t=>{
 const f=await fixture(t);await f.init();const manifest=await readReleaseManifest(f.root);
 assert.equal(manifest.sourceCommit,null);assert.equal(manifest.sourceDirty,true);assert.equal(manifest.android.sourceTree,null);
});
