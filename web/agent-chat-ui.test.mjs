import test from 'node:test';
import assert from 'node:assert/strict';
import {fixedFlow,source} from './fixed-flow-ui-test-helper.mjs';
import {renderStudioSocialLogin} from './social-login-ui.mjs';
import {agentUiSources} from './scripts/generate-agent-ui.mjs';

const {agents,html:generatedHtml,flow:generatedFlow}=agentUiSources();
const tile=(el,id)=>el('agentDialog').querySelector('[data-agent="'+id+'"]');
const star=(el,id)=>el('agentDialog').querySelector('[data-agent-star="'+id+'"]');
const selected=el=>[...el('agentDialog').querySelectorAll('[data-agent-star][aria-pressed="true"]')].map(button=>button.dataset.agentStar);
const label=node=>node.getAttribute('aria-label');

test('the six icons and fixed destinations match the shared Android catalogue',async()=>{
 assert.equal(agents.length,6);
 assert.ok(source('index.html')===generatedHtml,'Run node web/scripts/generate-agent-ui.mjs to update logos');
 assert.ok(source('flow.js')===generatedFlow,'Run node web/scripts/generate-agent-ui.mjs to update destinations');
 const f=await fixedFlow(),{el}=f;
 try{
  assert.equal(el('agentDialog').querySelectorAll('button[data-agent]').length,agents.length);
  assert.equal(el('agentDialog').querySelectorAll('button[data-agent-star]').length,agents.length);
  for(const {id,label:name} of agents){
   const button=tile(el,id);
   assert.equal(label(button),name);
   assert.match(button.querySelector('img').src,/^data:image\/png;base64,/);
   assert.equal(button.nextElementSibling,star(el,id));
   assert.equal(star(el,id).getAttribute('aria-pressed'),'false');
   assert.ok(label(star(el,id)).includes(name));
  }
  for(const node of [...el('agentTools').querySelectorAll('button,a'),...el('agentDialog').querySelectorAll('button,a')]){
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
  assert.equal(opened.length,0);
  for(const {id,label:name,host} of agents){
   el('agentButton').click();
   assert.equal(el('agentDialog').open,true);
   assert.equal(el('agentTab').hidden,true);
   const url='https://'+host+'/',button=tile(el,id);
   button.dataset.host='untrusted.invalid'; // URL is never taken from the DOM.
   button.click();
   assert.equal(opened.length,1);
   assert.equal(el('agentDialog').open,false);
   assert.equal(el('agentFavorite').hidden,false);
   assert.equal(el('agentFavorite').querySelector('img').src,button.querySelector('img').src);
   assert.deepEqual(selected(el),[],'opening a chat never pins it');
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
   el('agentFavorite').click();
   assert.equal(opened.length,1);assert.equal(opened.pop()[0],url);
   assert.equal(el('agentDialog').open,false);
  }
  el('agentButton').click();el('agentClose').click();
  assert.equal(el('agentDialog').open,false);assert.equal(el('agentTab').hasAttribute('href'),false);
  assert.ok(f.showing('confirm'));assert.ok(el('privacyConsent').checked);
  assert.equal(photo,el('personInput').files[0]);assert.equal(clip,el('motionInput').files[0]);
  assert.equal(f.calls.length,calls);assert.deepEqual([...f.storage],storage);
  assert.equal(f.uploads.length+f.quotes.length+f.starts.length+f.checkouts.length,0);
  assert.equal(w.location.href,'https://rig.example.chatgpt.site/?prompt=private#private');
 }finally{f.close();}
});

test('the most recent choice yields to a pin, unpinning clears it until a new launch, and sign-out forgets it',async()=>{
 const f=await fixedFlow(),{el,w}=f,opened=[];
 try{
  const shortcut=el('agentFavorite'),storage=[...f.storage];
  const pick=id=>{el('agentButton').click();tile(el,id).click();};
  w.open=url=>{opened.push(url);return null;};
  pick('chatgpt');assert.ok(label(shortcut).includes('ChatGPT'));
  el('agentButton').click();star(el,'chatgpt').click();assert.deepEqual(selected(el),['chatgpt']);
  tile(el,'gemini').click();shortcut.click();
  assert.deepEqual(opened,['https://chatgpt.com/','https://gemini.google.com/','https://chatgpt.com/']);
  el('agentButton').click();star(el,'chatgpt').click();el('agentClose').click();
  assert.ok(shortcut.hidden);assert.deepEqual(selected(el),[]);
  pick('grok');assert.ok(label(shortcut).includes('Grok'));
  assert.deepEqual(selected(el),[]);
  assert.deepEqual([...f.storage],storage);assert.equal(w.localStorage.length+w.sessionStorage.length,0);
  el('authLogout').click();assert.equal(label(shortcut),null);assert.ok(shortcut.hidden);
  assert.equal(shortcut.querySelector('img'),null);
 }finally{f.close();}
});

test('a thrown popup error only updates the shortcut if the user chooses the manual link',async()=>{
 const f=await fixedFlow(),{el,w}=f;
 try{
  w.open=()=>{throw new Error('Blocked');};
  el('agentButton').click();tile(el,'gemini').click();
  assert.equal(el('agentFavorite').hidden,true);
  el('agentTab').addEventListener('click',event=>event.preventDefault(),{once:true});
  el('agentTab').click();
  assert.ok(label(el('agentFavorite')).includes('Gemini'));
  assert.deepEqual(selected(el),[]);
  w.rigSessionActive=()=>true;
  w.eval(source('flow.js'));
  assert.equal(el('agentFavorite').hidden,true);
  assert.equal(el('agentTab').hasAttribute('href'),false);
 }finally{f.close();}
});

test('switching or clearing the only favorite is local and never launches a chat',async()=>{
 const f=await fixedFlow(),{el,w}=f;
 try{
  let attempts=0;w.open=()=>{attempts++;};
  await f.toConfirm();
  const calls=f.calls.length,storage=[...f.storage],favorite=el('agentFavorite');
  assert.ok(favorite.hidden);
  star(el,'chatgpt').click();assert.ok(favorite.hidden,'hidden controls cannot change favorites');
  el('agentButton').click();
  for(const {id,label:name} of agents){
   star(el,id).click();
   assert.ok(el('agentDialog').open);
   assert.deepEqual(selected(el),[id]);
   assert.equal(favorite.hidden,false);assert.ok(label(favorite).includes(name));
   assert.equal(favorite.querySelectorAll('img').length,1);
   assert.equal(favorite.querySelector('img').src,tile(el,id).querySelector('img').src);
   assert.equal(favorite.textContent.trim(),'');
  }
  star(el,'copilot').click();
  assert.deepEqual(selected(el),[]);assert.ok(favorite.hidden);
  assert.equal(label(favorite),null);assert.equal(favorite.querySelector('img'),null);
  el('agentClose').click();favorite.click();
  assert.equal(attempts,0);assert.equal(f.calls.length,calls);
  assert.deepEqual([...f.storage],storage);assert.equal(w.localStorage.length+w.sessionStorage.length,0);
  assert.ok(f.showing('confirm'));assert.ok(el('privacyConsent').checked);
 }finally{f.close();}
});

test('one-tap favorite uses a side window on desktop, with an unobstructed Studio and a manual fallback',async()=>{
 const f=await fixedFlow(),{el,w}=f,opened=[];
 try{
  Object.defineProperties(w.screen,{availWidth:{value:1600},availHeight:{value:900}});
  w.open=(...args)=>{opened.push(args);return null;};
  await f.pick();f.next();assert.ok(f.showing('choose'));
  el('agentButton').click();star(el,'claude').click();el('agentClose').click();
  assert.equal(opened.length,0);
  for(const {id,host} of agents){
   el('agentButton').click();tile(el,id).click();
   assert.equal(opened.shift()[0],'https://'+host+'/');
   assert.deepEqual(selected(el),['claude']);
   assert.equal(el('agentDialog').open,false);
   el('agentFavorite').click();
   assert.equal(el('agentDialog').open,false);
   assert.equal(opened.length,1);
   const [url,target,features]=opened.shift();
   assert.equal(url,'https://claude.ai/');assert.equal(target,'_blank');
   for(const flag of ['popup','noopener','noreferrer','left=1120','width=480'])assert.ok(features.split(',').includes(flag));
   assert.equal(el('agentTab').href,url);assert.equal(el('agentTab').hidden,false);
   assert.equal(el('agentTab').closest('dialog'),null);
   assert.equal(el('agentTab').target,'_blank');assert.equal(el('agentTab').rel,'noopener noreferrer');
  }
  f.next();assert.ok(f.showing('confirm'));
  assert.equal(el('agentTab').hidden,true);assert.equal(el('agentTab').hasAttribute('href'),false);
  assert.equal(f.uploads.length+f.quotes.length+f.starts.length,0);
 }finally{f.close();}
});

test('a replaced session or logout removes its favorite and fallback before a new flow starts',async()=>{
 const f=await fixedFlow(),{el,w}=f;
 try{
  let attempts=0;w.open=()=>{attempts++;throw new Error('Blocked');};
  el('agentButton').click();star(el,'copilot').click();el('agentClose').click();
  el('agentFavorite').click();assert.equal(attempts,1);
  assert.equal(el('agentTab').href,'https://copilot.microsoft.com/');
  w.rigSessionActive=()=>true;
  el('agentFavorite').click();assert.equal(attempts,1,'an old listener cannot use a new session');
  w.eval(source('flow.js'));
  assert.deepEqual(selected(el),[]);assert.ok(el('agentFavorite').hidden&&el('agentTab').hidden);
  el('agentButton').click();star(el,'grok').click();el('agentClose').click();
  el('agentFavorite').click();assert.equal(attempts,2);
  assert.equal(el('agentTab').href,'https://grok.com/');
  el('authLogout').click();
  assert.ok(el('agentTools').hidden&&el('agentFavorite').hidden);
  assert.deepEqual(selected(el),[]);assert.equal(el('agentFavorite').querySelector('img'),null);
  assert.equal(el('agentTab').hasAttribute('href'),false);
  el('agentFavorite').click();assert.equal(attempts,2);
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

for(const [language,title,privacy,tab,starText,favoriteText] of [
 ['nl','Mijn agent','geen tekst of bestanden','Open Claude in een nieuw tabblad','Claude als favoriet','Favoriet Claude openen'],
 ['en','My agent','any text or files','Open Claude in a new tab','Favorite Claude','Open favorite Claude'],
 ['fr','Mon agent','ni texte ni fichier','Ouvrir Claude dans un nouvel onglet','Claude en favori','Ouvrir mon favori Claude']
])test('agent controls follow the Studio sign-in language ('+language+')',async()=>{
 const html=renderStudioSocialLogin(source('index.html'),{providers:['google'],language});
 const f=await fixedFlow({html}),{el,w}=f;
 try{
  w.open=()=>null;
  assert.equal(label(el('agentButton')),title);assert.equal(label(el('agentDialog')),title);
  assert.equal(el('agentDialog').lang,language);assert.ok(el('agentDescription').textContent.includes(privacy));
  el('agentButton').click();assert.equal(label(star(el,'claude')),starText);
  star(el,'claude').click();assert.equal(label(el('agentFavorite')),favoriteText);
  tile(el,'claude').click();
  assert.equal(label(el('agentTab')),tab);
  assert.equal(el('agentHelp').getAttribute('role'),'status');assert.ok(el('agentHelp').textContent.includes(tab));
 }finally{f.close();}
});
