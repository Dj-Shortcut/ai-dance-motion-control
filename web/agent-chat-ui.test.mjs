import test from 'node:test';
import assert from 'node:assert/strict';
import {fixedFlow,source} from './fixed-flow-ui-test-helper.mjs';
import {renderStudioSocialLogin} from './social-login-ui.mjs';
import {agentUiSources} from './scripts/generate-agent-ui.mjs';

const {agents,html:generatedHtml,flow:generatedFlow}=agentUiSources();
const tile=(el,id)=>el('agentDialog').querySelector('[data-agent="'+id+'"]');
const label=node=>node.getAttribute('aria-label');

test('the six icons and fixed destinations match the shared Android catalogue',async()=>{
 assert.equal(agents.length,6);
 assert.ok(source('index.html')===generatedHtml,'Run node web/scripts/generate-agent-ui.mjs to update logos');
 assert.ok(source('flow.js')===generatedFlow,'Run node web/scripts/generate-agent-ui.mjs to update destinations');
 const f=await fixedFlow(),{el}=f;
 try{
  assert.equal(el('agentDialog').querySelectorAll('button[data-agent]').length,agents.length);
  for(const {id,label:name} of agents){
   const button=tile(el,id);
   assert.equal(label(button),name);
   assert.match(button.querySelector('img').src,/^data:image\/png;base64,/);
  }
  for(const node of [el('agentButton'),...el('agentDialog').querySelectorAll('button,a')]){
   assert.equal(node.textContent.trim(),'');
   assert.equal(node.hasAttribute('title'),false);
  }
 }finally{f.close();}
});

test('each of the six tiles opens exactly one isolated provider window without sending the RIG draft',async()=>{
 const f=await fixedFlow(),{el,w}=f,opened=[];
 try{
  w.open=(...args)=>{opened.push(args);return null;}; // noopener also returns null on success
  await f.toConfirm({tier:'pro'});
  const photo=el('personInput').files[0],clip=el('motionInput').files[0];
  const calls=f.calls.length,storage=[...f.storage];
  w.history.replaceState(null,'','/?prompt=private#private');
  assert.equal(el('agentButton').hidden,false);
  assert.equal(el('agentButton').closest('#rigStudio'),el('rigStudio'));
  assert.equal(el('agentDialog').querySelector('iframe,form,input,textarea'),null);
  tile(el,'chatgpt').click(); // a closed dialog cannot launch a provider
  el('agentButton').click();
  assert.equal(el('agentDialog').open,true);
  assert.equal(el('agentTab').hidden,true);
  assert.equal(opened.length,0);
  for(const {id,label:name,host} of agents){
   const url='https://'+host+'/',button=tile(el,id);
   button.dataset.host='untrusted.invalid'; // URL is never taken from the DOM.
   button.click();
   assert.equal(opened.length,1);
   const [href,target,features]=opened.pop();
   assert.equal(href,url);assert.equal(target,'_blank');
   for(const flag of ['popup','noopener','noreferrer'])assert.ok(features.split(',').includes(flag));
   const link=el('agentTab');
   assert.equal(link.hidden,false);assert.equal(link.href,url);
   assert.equal(link.target,'_blank');assert.equal(link.getAttribute('referrerpolicy'),'no-referrer');
   assert.ok(link.relList.contains('noopener')&&link.relList.contains('noreferrer'));
   assert.ok(label(link).includes(name));assert.equal(link.textContent.trim(),'');
   assert.equal(link.querySelectorAll('img').length,1);
   assert.equal(link.querySelector('img').src,button.querySelector('img').src);
  }
  el('agentClose').click();
  assert.equal(el('agentDialog').open,false);assert.equal(el('agentTab').hasAttribute('href'),false);
  assert.ok(f.showing('confirm'));assert.ok(el('privacyConsent').checked);
  assert.equal(photo,el('personInput').files[0]);assert.equal(clip,el('motionInput').files[0]);
  assert.equal(f.calls.length,calls);assert.deepEqual([...f.storage],storage);
  assert.equal(f.uploads.length+f.quotes.length+f.starts.length+f.checkouts.length,0);
  assert.equal(w.location.href,'https://rig.example.chatgpt.site/?prompt=private#private');
 }finally{f.close();}
});

test('a signed-in pilot can use their browser language when the sign-in controls are absent',async()=>{
 const html=source('index.html').replace('<!--rig-direct-signin-->','<span id="rigPilotSignout" hidden></span>');
 const f=await fixedFlow({html});
 try{
  Object.defineProperty(f.w.navigator,'languages',{value:['de-DE','fr-BE','en']});
  f.w.eval(source('flow.js'));
  assert.equal(label(f.el('agentButton')),'Mon agent');
  assert.equal(f.el('agentDialog').lang,'fr');
 }finally{f.close();}
});

test('a refused popup leaves a manual link, and a session change closes off both actions',async()=>{
 const f=await fixedFlow({funding:'owner-provider'}),{el,w}=f;
 try{
  let attempts=0;
  w.open=()=>{attempts++;throw new Error('Blocked');};
  el('agentButton').click();tile(el,'claude').click();
  assert.equal(attempts,1);assert.equal(el('agentTab').hidden,false);
  assert.equal(el('agentTab').href,'https://claude.ai/');
  w.rigSessionActive=()=>false;
  tile(el,'chatgpt').click();assert.equal(attempts,1);
  assert.equal(el('agentTab').dispatchEvent(new w.MouseEvent('click',{cancelable:true})),false);
  w.rigFlowDispose();
  assert.equal(el('agentDialog').open,false);assert.equal(el('agentButton').hidden,true);
  assert.equal(el('agentTab').hasAttribute('href'),false);
  el('agentButton').click();assert.equal(el('agentDialog').open,false);
 }finally{f.close();}
});

for(const [language,title,privacy,tab] of [
 ['nl','Mijn agent','geen tekst of bestanden','Open Claude in een nieuw tabblad'],
 ['en','My agent','any text or files','Open Claude in a new tab'],
 ['fr','Mon agent','ni texte ni fichier','Ouvrir Claude dans un nouvel onglet']
])test('agent controls follow the Studio sign-in language ('+language+')',async()=>{
 const html=renderStudioSocialLogin(source('index.html'),{providers:['google'],language});
 const f=await fixedFlow({html}),{el,w}=f;
 try{
  w.open=()=>null;
  assert.equal(label(el('agentButton')),title);assert.equal(label(el('agentDialog')),title);
  assert.equal(el('agentDialog').lang,language);assert.ok(el('agentDescription').textContent.includes(privacy));
  el('agentButton').click();tile(el,'claude').click();
  assert.equal(label(el('agentTab')),tab);
  assert.equal(el('agentHelp').getAttribute('role'),'status');assert.ok(el('agentHelp').textContent.includes(tab));
 }finally{f.close();}
});
