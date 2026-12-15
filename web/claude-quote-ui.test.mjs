// Studio opening a RIG video prepared in Claude (#rig-claude-quote=<id>).
import test from 'node:test';
import assert from 'node:assert/strict';
import {fixedFlow,settle} from './fixed-flow-ui-test-helper.mjs';

const ID='66666666-6666-4666-8666-666666666666',TOKEN='T'.repeat(43);
const reply=id=>({id,quality:'photo-standard',durationSeconds:6,billedSeconds:6,priceCents:250,currency:'EUR',expiresAt:Date.now()+600000,keepSound:true,approvalToken:TOKEN,idempotencyKey:'rigchatgpt_'+id});

test('after sign-in on the hosted Site, a Claude quote waits for Studio\'s video setup and starts only with its own approval',async()=>{
 const f=await fixedFlow({claudeQuote:reply,beforeGeneration:w=>{
  // Sign-in returned to "/" without the fragment; the boot kept the id in this tab.
  w.sessionStorage.setItem('rig-claude-quote',JSON.stringify({id:ID,at:Date.now()}));
  w.rigVideoEnabled=false;delete w.rigVideoQualities;delete w.rigVideoFunding;
 }});
 try{
  await new Promise(resolve=>setTimeout(resolve,20));
  assert.equal(f.calls.some(([path])=>path.startsWith('/api/generation-quotes/')),false,'nothing opens before the video setup');
  assert.equal(f.w.sessionStorage.getItem('rig-claude-quote'),null,'the kept link is used once');
  Object.assign(f.w,{rigVideoEnabled:true,rigVideoFunding:'credits',rigVideoQualities:['photo-standard','photo-pro','video-swap']});
  f.d.dispatchEvent(new f.w.Event('rig-video-availability'));
  await settle(()=>!f.el('confirmGeneration').hidden,'Claude quote did not open: '+f.el('quoteMessage').textContent);
  assert.equal(f.el('quoteDialog').open,true);
  f.el('confirmGeneration').click();
  await settle(()=>f.starts.length===1,'confirm did not start');
  assert.equal(f.starts[0].quoteId,ID);assert.equal(f.starts[0].approvalToken,TOKEN);assert.equal(f.starts[0].idempotencyKey,'rigchatgpt_'+ID);
 }finally{f.close();}
});

test('on the hosted Site a Claude quote without an approval, a stale kept link or unavailable videos never offer a start',async()=>{
 const noApproval=await fixedFlow({claudeQuote:id=>{const {approvalToken,idempotencyKey,...rest}=reply(id);return rest;},beforeGeneration:w=>w.sessionStorage.setItem('rig-claude-quote',JSON.stringify({id:ID,at:Date.now()}))});
 try{await settle(()=>/opnieuw in Claude/.test(noApproval.el('quoteMessage').textContent),'missing approval was not refused: '+noApproval.el('quoteMessage').textContent);assert.equal(noApproval.el('confirmGeneration').hidden,true);}finally{noApproval.close();}
 const stale=await fixedFlow({claudeQuote:reply,beforeGeneration:w=>w.sessionStorage.setItem('rig-claude-quote',JSON.stringify({id:ID,at:Date.now()-11*60*1000}))});
 try{await new Promise(resolve=>setTimeout(resolve,20));assert.equal(stale.calls.some(([path])=>path.startsWith('/api/generation-quotes/')),false);assert.equal(stale.el('quoteDialog').open,false);}finally{stale.close();}
 const off=await fixedFlow({claudeQuote:reply,beforeGeneration:w=>{w.sessionStorage.setItem('rig-claude-quote',JSON.stringify({id:ID,at:Date.now()}));w.rigVideoEnabled=false;}});
 try{off.d.dispatchEvent(new off.w.Event('rig-video-availability'));await new Promise(resolve=>setTimeout(resolve,20));assert.match(off.el('quoteMessage').textContent,/niet beschikbaar/);assert.equal(off.el('confirmGeneration').hidden,true);assert.equal(off.calls.some(([path])=>path.startsWith('/api/generation-quotes/')),false);}finally{off.close();}
});
