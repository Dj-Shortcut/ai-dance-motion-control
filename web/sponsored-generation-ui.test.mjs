// Funding-specific quote wording for the fixed products: credits and gift
// accounts count videos, the private test owner sees test videos and no
// provider cost leaks into customer text.
import test from 'node:test';
import assert from 'node:assert/strict';
import {fixedFlow,settle} from './fixed-flow-ui-test-helper.mjs';

for(const funding of ['credits','sponsored','owner'])test(`${funding} sees a video count and confirmation without starting a generation`,async()=>{
 const f=await fixedFlow({funding,quoteResponse:()=>({providerEstimateUsdMicros:672000})});
 try{
  await f.quote({tier:'pro'});assert.equal(f.el('confirmGeneration').hidden,false,f.el('quoteMessage').textContent);
  const quote=f.el('quoteMessage').textContent;
  if(funding==='owner')assert.equal(quote,"Kost: 2 video's van je testtegoed.");
  else assert.equal(quote,"Kost: 2 video's. Je hebt nog 5 video's. Mislukt de video door ons, dan krijg je je video terug.");
  assert.doesNotMatch(quote,/fal|USD|\$|€|0,672|seconde/i);
  assert.equal(f.calls.some(([path])=>path===(funding==='sponsored'?'/api/payments/balance':'/api/sponsor-invitations/status')),false,'each funding reads only its own balance');
  assert.equal(f.starts.length,0);
 }finally{f.close();}
});

test('a sponsored quote above the remaining gift cannot be confirmed and never opens Mollie',async()=>{
 const f=await fixedFlow({funding:'sponsored',balance:250});
 try{
  await f.quote({tier:'pro'});
  assert.equal(f.el('confirmGeneration').hidden,true);assert.equal(f.el('quoteMessage').textContent,"Deze video kost 2 video's. Je hebt nog 1 video.");
  assert.equal(f.el('creditsDialog').open,false,'gift accounts cannot buy videos');
  f.el('confirmGeneration').click();await new Promise(resolve=>setTimeout(resolve,10));
  assert.equal(f.starts.length,0);assert.equal(f.storage.get('rig-generation-pending'),undefined);
 }finally{f.close();}
});

test('an ineligible gift status cannot expose a confirmation',async()=>{
 const f=await fixedFlow({funding:'sponsored',sponsorState:'expired'});
 try{await f.quote();assert.equal(f.el('confirmGeneration').hidden,true);assert.match(f.el('quoteMessage').textContent,/konden niet worden gecontroleerd/);assert.equal(f.starts.length,0);}finally{f.close();}
});

test('unknown funding never shows owner or provider cost wording',async()=>{
 for(const funding of [undefined,'unrecognised']){
  const f=await fixedFlow({funding,quoteResponse:()=>({providerEstimateUsdMicros:672000})});
  try{
   await f.quote();assert.doesNotMatch(f.el('quoteMessage').textContent+f.el('confirmCost').textContent,/fal|USD|\$|€|fictief|klantprijs|voorstel/i);
  }finally{f.close();}
 }
});

test('a balance that cannot be verified blocks the confirmation',async()=>{
 const f=await fixedFlow({balance:-1});
 try{await f.quote();assert.equal(f.el('confirmGeneration').hidden,true);assert.match(f.el('quoteMessage').textContent,/konden niet worden gecontroleerd/);}finally{f.close();}
});
