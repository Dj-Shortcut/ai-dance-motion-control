import test from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {handleNativeSiteLogin} from './native-sites-login.mjs';
import {NATIVE_CALLBACK} from './native-auth.mjs';

const site=new URL(NATIVE_CALLBACK).origin;
const challenge='v'.repeat(43),state='s'.repeat(43),code='c'.repeat(43);
const fields=new URLSearchParams({flow:'app-link-v1',challenge,state});
const path='/native/signin?'+fields;
const userId='u-12345678-abcd-4000-8000-123456789abc';
const readBytes=async stream=>new Uint8Array(await new Response(stream).arrayBuffer());
const ready=async()=>Response.json({enabled:true});
const html=async response=>new JSDOM(await response.text()).window.document;
const run=(request,context=async()=>null,fetchImpl=ready)=>handleNativeSiteLogin(request,{}, {context,fetchImpl,readBytes});
const get=(path,language,cookie)=>new Request(site+path,{headers:{...(language?{'accept-language':language}:{}),...(cookie?{cookie}:{})}});
const post=(path,body,language,cookie)=>new Request(site+path,{
 method:'POST',headers:{origin:site,'content-type':'application/x-www-form-urlencoded','accept-language':language,cookie},body:String(body)
});

for(const [lang,signin,consent,accountRef,open,failed] of [
 ['en','Sign in with ChatGPT','Continue on your phone','Account reference','Open RIG','Sign-in failed'],
 ['fr','Se connecter avec ChatGPT','Continuer sur votre téléphone','Référence du compte','Ouvrir RIG','La connexion a échoué'],
 ['nl','Inloggen met ChatGPT','Doorgaan op je telefoon','Accountreferentie','Open RIG','Aanmelden is niet gelukt']
]){
 test(lang+' stays selected through platform sign-in, consent and Android App Link',async()=>{
  const start=await run(get(path,lang));
  assert.equal(start.status,200);
  const setCookie=start.headers.get('set-cookie');
  assert.match(setCookie,/^__Secure-rig-native-lang=/);
  for(const attribute of ['Path=/native/','Max-Age=900','Secure','HttpOnly','SameSite=Lax'])assert.ok(setCookie.includes(attribute));
  assert.ok(!setCookie.includes(state)&&!setCookie.includes(challenge));
  const cookie=setCookie.split(';')[0];
  const startPage=await html(start);
  assert.equal(startPage.documentElement.lang,lang);
  assert.equal(startPage.querySelector('.review-signin').lang,lang);
  const login=startPage.querySelector('a');
  assert.equal(login.textContent,signin);
  assert.equal(new URL(login.getAttribute('href'),site).searchParams.get('return_to'),path);

  const browser=lang==='en'?'fr':'en';
  const sent=[];
  const context=async()=>({userId,session:{mode:'live'},request:async(route,options)=>{
   sent.push([route,JSON.parse(options.body)]);
   return Response.json({code},{status:201});
  }});
  const signedIn=await run(get(path,browser,cookie),context);
  const formPage=await html(signedIn);
  assert.equal(formPage.documentElement.lang,lang);
  assert.equal(formPage.querySelector('.account-reference').previousElementSibling.textContent,accountRef);
  assert.equal(formPage.querySelector('.account-reference').textContent,'RIG-'+userId.slice(2).toUpperCase());
  const form=formPage.querySelector('form[action="/native/authorize"]');
  assert.equal(form.querySelector('button').textContent,consent);
  assert.deepEqual([...form.querySelectorAll('input')].map(input=>[input.name,input.value]),Array.from(fields));

  const finish=await run(post('/native/authorize',fields,browser,cookie),context);
  const page=await html(finish);
  assert.equal(finish.headers.get('referrer-policy'),'no-referrer');
  assert.equal(page.documentElement.lang,lang);
  assert.equal(page.querySelector('a').textContent,open);
  assert.equal(page.querySelector('a').getAttribute('href'),NATIVE_CALLBACK+'?code='+code+'&state='+state);
  assert.deepEqual(sent,[['/api/internal/native-auth/authorize',{challenge}]]);
  const fallback=await run(get('/native/callback?code='+code+'&state='+state,browser,cookie));
  assert.equal(fallback.headers.get('content-language'),lang);
  assert.ok(!(await fallback.text()).includes(code));

  const invalid=await run(get(path+'&role=owner',lang),()=>assert.fail('Invalid fields must not reach account context'));
  assert.equal(invalid.status,400);
  assert.equal((await html(invalid)).querySelector('h1').textContent,failed);
 });
}

test('new sign-ins choose a supported language independently of older sign-in cookies',async()=>{
 const initial=await run(get(path,'de-DE,fr-CA;q=0.7,en-US;q=0.9,nl;q=0.0'));
 assert.equal(initial.headers.get('content-language'),'en');
 const oldCookie=initial.headers.get('set-cookie').split(';')[0];
 const other=new URLSearchParams(fields);other.set('state','x'.repeat(43));
 const next=await run(get('/native/signin?'+other,'fr',oldCookie));
 assert.equal(next.headers.get('content-language'),'fr');
 const tampered=await run(get(path,'fr',oldCookie.replace('=en.','=xx.')));
 assert.equal(tampered.headers.get('content-language'),'fr');
 const legacy=await run(get(path));
 assert.equal(legacy.headers.get('content-language'),'nl');
 assert.equal(legacy.headers.get('set-cookie'),null);
 assert.equal((await html(legacy)).querySelector('.review-signin').lang,'en');
});

test('retry and review failures use the selected language, without exposing credentials',async()=>{
 const response=await run(get(path,'en'),()=>{throw Error('internal detail')});
 const page=await html(response);
 assert.equal(response.status,503);
 assert.equal(page.querySelector('a').textContent,'Check again');
 assert.equal(page.querySelector('a').getAttribute('href'),path);
 const cookie=response.headers.get('set-cookie').split(';')[0];
 const review=new URLSearchParams(fields);
 review.set('username','playreview');
 review.set('credential','z'.repeat(43));
 const denied=await run(post('/native/review-authorize',review,'nl',cookie),async()=>null,async()=>new Response(null,{status:401}));
 assert.equal(denied.status,401);
 const text=await denied.text();
 assert.ok(text.includes('Review sign-in was not accepted'));
 assert.ok(!text.includes(review.get('credential')));
});

test('native sign-in returns to the same app transaction through the direct provider chooser',async()=>{
 const configured={
  RIG_SOCIAL_LOGIN_ENABLED:'yes',RIG_PRODUCTION_PAYMENTS_ENABLED:'yes',
  RIG_GOOGLE_CLIENT_ID:'fixture.apps.googleusercontent.com',RIG_GOOGLE_CLIENT_SECRET:'fixture-only',
  RIG_SOCIAL_COOKIE_KEY:'ab'.repeat(32),RIG_SITES_PRODUCER_ORIGIN:site,
  RIG_SITES_PROJECT_ID:'appgprj_6aeec13b50448191b88da670dac8aa98',RIG_PRODUCTION_SITES_BRIDGE_KEY:'ab'.repeat(32),
  RIG_PRODUCTION_BRIDGE_ORIGIN:'https://rig-api.shortcut-computerguy.workers.dev'
 };
 for(const [lang,label] of [['nl','Aanmeldmethode kiezen'],['en','Choose a sign-in method'],['fr','Choisir un mode de connexion']]){
  const response=await handleNativeSiteLogin(get(path,lang),configured,{context:async()=>null,fetchImpl:ready,readBytes});
  const dom=new JSDOM(await response.text(),{url:site+path});
  try{
   const link=dom.window.document.querySelector('a');
   assert.equal(link.textContent,label);
   const next=new URL(link.href);
   assert.equal(next.origin,site);
   assert.equal(next.pathname,'/auth/signin');
   assert.equal(next.searchParams.get('return_to'),path);
  }finally{dom.window.close();}
 }
});
