import test from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {nativeOriginFixtureResponse} from './native-login-origin-fixture.mjs';
import {NATIVE_CALLBACK,nativePkceChallenge} from './native-auth.mjs';
const origin='http://127.0.0.1:54321';
function consentForm(html){
 const dom=new JSDOM(html,{url:origin+'/fixed'});
 try{
  const form=dom.window.document.querySelector('form[action="/native/authorize"]');assert.ok(form,'the real app-link consent form must be visible');assert.equal(form.method,'post');
  const values=new URLSearchParams([...form.querySelectorAll('input')].map(input=>{assert.equal(input.type,'hidden');return[input.name,input.value]}));
  assert.deepEqual([...values.keys()],['flow','challenge','state','consent']);assert.equal(values.get('flow'),'app-link-v1');assert.match(values.get('challenge'),/^[A-Za-z0-9_-]{43}$/);assert.match(values.get('state'),/^[A-Za-z0-9_-]{43}$/);
  assert.match(values.get('consent'),/^\d{13}\.[a-f0-9]{64}$/);
  assert.equal(form.querySelector('button[type="submit"]').textContent,'Doorgaan op je telefoon');
  assert.equal(dom.window.document.querySelector('.account-reference')?.textContent,'RIG-11111111-1111-4111-8111-111111111111');
  assert.doesNotMatch(html,/Update de RIG-app|review-signin"><summary/);
  return values;
 }finally{dom.window.close();}
}
test('local browser fixture returns actual app-link-v1 consent with identical CSP and only the referrer header changed',async t=>{
 const now=Date.now();t.mock.method(Date,'now',()=>now);
 const external=t.mock.method(globalThis,'fetch',()=>{throw Error('External services forbidden')});
 const broken=await nativeOriginFixtureResponse(new Request(origin+'/broken'),{origin});
 const fixed=await nativeOriginFixtureResponse(new Request(origin+'/fixed'),{origin});
 assert.equal(broken.status,200);assert.equal(fixed.status,200);assert.equal(broken.headers.get('referrer-policy'),'no-referrer');assert.equal(fixed.headers.get('referrer-policy'),'same-origin');assert.equal(broken.headers.get('content-security-policy'),fixed.headers.get('content-security-policy'));const fixedHtml=await fixed.text();assert.equal(await broken.text(),fixedHtml);
 const values=consentForm(fixedHtml);assert.equal(values.get('challenge'),await nativePkceChallenge('v'.repeat(43)));assert.equal(values.get('state'),'s'.repeat(43));assert.equal(external.mock.callCount(),0);
});
test('the actual consent form rejects opaque, absent and cross-site Origin but returns an exact callback after a same-origin POST',async t=>{
 const external=t.mock.method(globalThis,'fetch',()=>{throw Error('External services forbidden')});
 const observations=[],page=await nativeOriginFixtureResponse(new Request(origin+'/fixed'),{origin});assert.equal(page.status,200);const values=consentForm(await page.text());
 for(const [value,status]of [['null',400],[null,400],['https://attacker.invalid',400],[origin,200]]){
  const response=await nativeOriginFixtureResponse(new Request(origin+'/native/authorize',{method:'POST',headers:{...(value===null?{}:{origin:value}),'sec-fetch-site':'same-origin','content-type':'application/x-www-form-urlencoded'},body:String(values)}),{origin,observations});assert.equal(response.status,status);
  const html=await response.text();
  if(status===200){
   const dom=new JSDOM(html);try{
    const callback=new URL(dom.window.document.querySelector('a')?.href);assert.equal(callback.origin+callback.pathname,NATIVE_CALLBACK);assert.deepEqual([...callback.searchParams.keys()],['code','state']);assert.equal(callback.searchParams.get('code'),'c'.repeat(43));assert.equal(callback.searchParams.get('state'),values.get('state'));assert.equal(response.headers.get('referrer-policy'),'no-referrer');
   }finally{dom.window.close();}
  }else assert.doesNotMatch(html,/native\/callback|rig_native_/);
 }
 assert.deepEqual(observations,[{origin:'null',secFetchSite:'same-origin',status:400},{origin:null,secFetchSite:'same-origin',status:400},{origin:'https://attacker.invalid',secFetchSite:'same-origin',status:400},{origin,secFetchSite:'same-origin',status:200}]);assert.doesNotMatch(JSON.stringify(observations),/challenge|code|state|cookie|token|userId/);assert.equal(external.mock.callCount(),0);
});
