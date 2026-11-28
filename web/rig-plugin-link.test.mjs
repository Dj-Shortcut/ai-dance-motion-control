import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {createRigSitesApp} from './rig-sites-app.mjs';

const origin='https://rig.example.chatgpt.site';
const fixtureListing='https://chatgpt.com/plugins/plugins_0123456789abcdef0123456789abcdef';
const template=readFileSync(new URL('./frontend/multiuser/index.html',import.meta.url),'utf8');
const uiFiles={'/multiuser/index.html':template,'/android/index.html':template};
const environment={RIG_SITES_PRODUCER_ORIGIN:origin};
const render=(app,path='/',language='nl')=>app.fetch(new Request(origin+path,{headers:{'accept-language':language}}),environment).then(r=>r.text());

test('website connect action needs one verified public RIG listing and ignores URL parameters',async()=>{
 for(const listings of [undefined,[],[fixtureListing,fixtureListing],['https://chatgpt.com/plugin_asdk_app_sites_any'],['https://chatgpt.com/plugins/plugin_asdk_app_sites_private'],['https://chatgpt.com/apps/rig/asdk_app_sites_owner'],['https://chatgpt.com/plugins/search'],['https://chatgpt.com/apps/'],['https://chatgpt.com/apps/rig/install'],['https://chatgpt.com/apps/docs/rig'],[fixtureListing+'?utm_source=rig'],[fixtureListing.replace('chatgpt.com','chatgpt.example')]]){
  const app=createRigSitesApp({uiFiles,verifiedPluginListings:listings});
  assert.doesNotMatch(await render(app,'/?utm_source='+encodeURIComponent(fixtureListing)),/class="rig-connect-link"|plugins_0123/);
 }
});

test('the two website placements share the approved listing and the supported browser language',async()=>{
 const app=createRigSitesApp({uiFiles,verifiedPluginListings:[fixtureListing]});
 for(const [header,lang,label] of [['nl-BE','nl','Koppel met ChatGPT'],['en-GB','en','Connect to ChatGPT'],['en;q=0.3,fr-BE;q=0.9','fr','Connecter à ChatGPT'],['de','nl','Koppel met ChatGPT']]){
  const html=await render(app,'/multiuser/',header);
  const link=`<a class="rig-connect-link" href="${fixtureListing}" target="_blank" rel="noopener noreferrer" lang="${lang}">${label}</a>`;
  assert.equal(html,template.replace('<!--rig-connect-signin-->',link).replace('<!--rig-connect-home-->',link));
 }
 assert.doesNotMatch(await render(app,'/android/'),/class="rig-connect-link"/);
});

test('verified details URLs may use a public app slug or a directory-specific identifier',async()=>{
 for(const path of ['/apps/rig-motion-studio/','/apps/rig-motion-studio/asdk_app_fixture','/apps/app/asdk_app_fixture','/plugins/plugins_fixture']){
  const url='https://chatgpt.com'+path,app=createRigSitesApp({uiFiles,verifiedPluginListings:[url]});
  const html=await render(app,'/?utm_source=unrelated');
  assert.equal(html.split(`href="${url}"`).length-1,2);
 }
});
