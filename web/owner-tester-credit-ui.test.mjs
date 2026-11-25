import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {JSDOM} from 'jsdom';

const script=readFileSync(new URL('./frontend/multiuser/owner-administration.js',import.meta.url),'utf8');
const USER='u-11111111-1111-4111-8111-111111111111',OTHER='u-22222222-2222-4222-8222-222222222222',ID='33333333-3333-4333-8333-333333333333',NOW=Date.parse('2026-11-25T15:00:00Z');
const person=(id=USER,displayName='Tester')=>({id,reference:'RIG-'+id.slice(2),displayName,email:'tester@example.invalid',firstSeenAt:NOW,lastActiveAt:NOW});
const users=items=>({profileTrackingAvailable:true,users:items,totalCount:items.length,nextCursor:null});
const campaign=(grants=[],extras={})=>({campaign:'play-closed-20261125',amountCents:500,maxRecipients:12,budgetCents:6000,issuedCents:grants.length*500,remainingCents:6000-grants.length*500,recipientCount:grants.length,remainingRecipients:12-grants.length,grants,...extras});
const grant=(userId=USER)=>({id:ID,userId,amountCents:500,createdAt:NOW});
const proof={challengeId:'device-proof',credential:{id:'verified'}};
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};};
const pause=()=>new Promise(r=>setTimeout(r,15));
const until=async predicate=>{for(let i=0;i<200;i++){if(predicate())return;await new Promise(r=>setTimeout(r,5));}throw Error('Tester credit UI did not settle');};
function fixture({handler,verify,people=[person()]}={}){
 const dom=new JSDOM('<button id="authLogout">Afmelden</button><section id="admin"></section>',{url:'https://rig.example.chatgpt.site/',runScripts:'outside-only'}),win=dom.window,d=win.document,calls=[],verifications=[];let active=true,changes=0,cancels=0;
 win.rigNativeSite=true;win.rigSessionActive=()=>active;win.rigRequest=async(path,options={})=>{calls.push([path,options]);return handler?handler(path,options,calls):Response.json(path.startsWith('/api/owner/users?')?users(people):campaign());};
 win.rigOwnerVerification={prepare:async(operation,payload)=>{verifications.push({operation,payload});return verify?verify(operation,payload):proof;},cancel:()=>{cancels++;}};
 win.eval(script);win.rigOwnerAdministration.mount(d.getElementById('admin'),{onChanged(){changes++;}});
 const open=id=>{const el=d.getElementById(id);el.open=true;el.dispatchEvent(new win.Event('toggle'));return el;};
 return {win,d,calls,verifications,open,stop(){active=false;},get changes(){return changes;},get cancels(){return cancels;},close(){win.rigOwnerAdministration.dispose();win.close();}};
}
const credits=f=>f.d.getElementById('ownerTesterCredits');
const status=f=>credits(f)?.querySelector('[role=status]');
const postCalls=f=>f.calls.filter(([,options])=>options.method==='POST');
async function ready(f){f.open('ownerUsers');await until(()=>f.d.querySelector('[data-owner-user]'));f.open('ownerTesterCredits');await until(()=>f.d.querySelector('[data-tester-credit-submit]'));}
function submit(f,user=USER){const form=f.d.querySelector('[data-tester-credit-user="'+user+'"]');assert.ok(form);form.dispatchEvent(new f.win.Event('submit',{bubbles:true,cancelable:true}));return form;}

test('test credit is closed by default and reads the fixed campaign only when requested',async()=>{
 const f=fixture();try{
  await pause();assert.equal(f.calls.length,0);assert.equal(credits(f).open,false);f.open('ownerUsers');await until(()=>f.d.querySelector('[data-owner-user]'));
  assert.deepEqual(f.calls.map(([path])=>path),['/api/owner/users?limit=25']);assert.equal(f.d.querySelector('[data-tester-credit-submit]'),null);
  f.open('ownerTesterCredits');await until(()=>f.d.querySelector('[data-tester-credit-submit]'));assert.equal(f.calls.at(-1)[0],'/api/owner/tester-credits');assert.equal(f.calls.at(-1)[1].cache,'no-store');assert.match(status(f).textContent,/nog 12 testers/);assert.match(credits(f).textContent,/Eenmalig €5 per tester/);assert.equal(postCalls(f).length,0);assert.equal(f.verifications.length,0);
 }finally{f.close();}
});

test('a grant waits for the exact device proof, blocks duplicate clicks and confirms its server ledger state',async()=>{
 const pending=deferred();let given=false;const f=fixture({verify:()=>pending.promise,handler:(path,options)=>{
  if(path.startsWith('/api/owner/users?'))return Response.json(users([person(),person(OTHER,'Andere tester')]));
  if(options.method==='POST'){given=true;return Response.json({...grant(),currency:'EUR',recorded:true,replayed:false});}
  return Response.json(campaign(given?[grant()]:[]));
 }});try{
  await ready(f);submit(f);await until(()=>f.verifications.length===1);assert.equal(postCalls(f).length,0);assert.equal([...f.d.querySelectorAll('[data-tester-credit-submit]')].every(el=>el.disabled),true);submit(f);submit(f,OTHER);assert.equal(f.verifications.length,1);
  pending.resolve(proof);await until(()=>f.changes===1);const verification=f.verifications[0],body=JSON.parse(postCalls(f)[0][1].body);assert.equal(verification.operation,'tester-credit');assert.deepEqual(Object.keys(verification.payload).sort(),['idempotencyKey','userId','amountCents','campaign'].sort());assert.equal(verification.payload.userId,USER);assert.equal(verification.payload.amountCents,500);assert.equal(verification.payload.campaign,'play-closed-20261125');assert.deepEqual(body,{...verification.payload,verification:proof});assert.equal(postCalls(f)[0][0],'/api/owner/tester-credits');assert.ok(f.d.querySelector('[data-tester-credit-granted="'+USER+'"]'));assert.equal(f.d.querySelector('[data-tester-credit-submit="'+USER+'"]'),null);assert.match(status(f).textContent,/toegekend/);assert.equal(postCalls(f).length,1);
 }finally{f.close();}
});

test('an unknown POST freezes further grants until fresh status reconciles and reuses the same account retry key',async()=>{
 let tries=0;const f=fixture({handler:(path,options)=>path.startsWith('/api/owner/users?')?Response.json(users([person()])):options.method==='POST'?(++tries===1?Response.json({error:'Uitkomst onbekend'},{status:503}):Response.json({...grant(),currency:'EUR',recorded:true,replayed:true})):Response.json(campaign())});try{
  await ready(f);submit(f);await until(()=>status(f).textContent.includes('uitkomst te controleren'));assert.equal(postCalls(f).length,1);const key=JSON.parse(postCalls(f)[0][1].body).idempotencyKey;assert.equal(f.d.querySelector('[data-tester-credit-submit]').disabled,true);submit(f);await pause();assert.equal(postCalls(f).length,1);
  credits(f).querySelector('button').click();await until(()=>!f.d.querySelector('[data-tester-credit-submit]').disabled);submit(f);await until(()=>postCalls(f).length===2);assert.equal(JSON.parse(postCalls(f)[1][1].body).idempotencyKey,key);await until(()=>status(f).textContent.includes('nog niet teruggevonden'));assert.equal(f.changes,0);
 }finally{f.close();}
});

test('cancel, logout, and session changes never post a grant or retain private owner data',async()=>{
 for(const scenario of ['cancel','logout','session']){
  const pending=deferred(),f=fixture({verify:()=>pending.promise});try{
   await ready(f);submit(f);await until(()=>f.verifications.length===1);if(scenario==='logout')f.d.getElementById('authLogout').click();if(scenario==='session')f.stop();pending.resolve(scenario==='cancel'?null:proof);await pause();assert.equal(postCalls(f).length,0);if(scenario==='cancel')assert.match(status(f).textContent,/niet afgerond/);else assert.equal(f.d.getElementById('admin').children.length,0);if(scenario==='logout')assert.ok(f.cancels>=1);
  }finally{f.close();}
 }
});

test('invalid budget data, excluded accounts and existing grants cannot expose a second credit action',async()=>{
 for(const invalid of [{remainingCents:7000},{maxRecipients:13},{campaign:'other-campaign'},{grants:[grant(),grant()],recipientCount:2,issuedCents:1000,remainingCents:5000,remainingRecipients:10}]){
  const f=fixture({handler:path=>Response.json(path.startsWith('/api/owner/users?')?users([person()]):campaign([],invalid))});try{f.open('ownerUsers');await until(()=>f.d.querySelector('[data-owner-user]'));f.open('ownerTesterCredits');await until(()=>status(f).textContent.includes('niet worden gecontroleerd'));assert.equal(f.d.querySelector('[data-tester-credit-submit]'),null);assert.equal(postCalls(f).length,0);}finally{f.close();}
 }
 const f=fixture({people:[person(),person(OTHER)],handler:path=>Response.json(path.startsWith('/api/owner/users?')?users([person(USER,'<img src=x onerror=steal()>'),person(OTHER)]):campaign([grant()],{excludedUserIds:[OTHER]}))});try{
  f.open('ownerUsers');await until(()=>f.d.querySelector('[data-owner-user]'));f.open('ownerTesterCredits');await until(()=>f.d.querySelector('[data-tester-credit-granted]'));assert.equal(f.d.querySelector('[data-tester-credit-submit]'),null);assert.match(f.d.getElementById('ownerUsers').textContent,/<img src=x onerror/);assert.equal(f.d.querySelector('img,script,svg'),null);assert.equal(postCalls(f).length,0);
 }finally{f.close();}
});

test('a denied or late campaign reply clears or cannot recreate protected owner content',async()=>{
 const pending=deferred();const f=fixture({handler:path=>path.startsWith('/api/owner/users?')?Response.json(users([person()])):pending.promise});try{
  f.open('ownerUsers');await until(()=>f.d.querySelector('[data-owner-user]'));f.open('ownerTesterCredits');await until(()=>f.calls.some(([path])=>path==='/api/owner/tester-credits'));f.d.getElementById('authLogout').click();pending.resolve(Response.json(campaign()));await pause();assert.equal(f.d.getElementById('admin').children.length,0);assert.equal(f.verifications.length,0);
 }finally{f.close();}
 const denied=fixture({handler:path=>path.startsWith('/api/owner/users?')?Response.json(users([person()])):Response.json({error:'Geen toegang'},{status:403})});try{
  denied.open('ownerUsers');await until(()=>denied.d.querySelector('[data-owner-user]'));denied.open('ownerTesterCredits');await until(()=>denied.d.getElementById('admin').children.length===0);assert.equal(postCalls(denied).length,0);
 }finally{denied.close();}
});


test('the owner sees the reviewed campaign cap and excluded account labels without enabling another gift',async()=>{
 const reviewer='u-44444444-4444-4444-8444-444444444444';
 const people=[person(),{...person(reviewer),displayName:null,email:null}];
 const statusData=campaign([],{maxRecipients:13,budgetCents:6500,remainingCents:6500,remainingRecipients:13,excludedUserIds:[reviewer],excludedAccounts:[{userId:reviewer,kind:'google-play-review'}]});
 const f=fixture({people,handler:path=>Response.json(path.startsWith('/api/owner/users?')?users(people):statusData)});try{
  await ready(f);assert.match(credits(f).textContent,/maximaal 13 testers/);assert.match(credits(f).textContent,/65,00/);
  const row=f.d.querySelector('[data-owner-user="'+reviewer+'"]');assert.match(row.textContent,/Google Play-reviewaccount/);assert.equal(row.querySelector('[data-tester-credit-submit]'),null);
  assert.ok(f.d.querySelector('[data-tester-credit-submit="'+USER+'"]'));assert.match(f.d.getElementById('ownerUsers').textContent,/inschrijving voor de Google Play-test is een aparte stap/);assert.equal(postCalls(f).length,0);
 }finally{f.close();}
});

test('excluded account labels must refer to server-excluded recipients and cannot carry arbitrary HTML or role names',async()=>{
 for(const excludedAccounts of [[{userId:USER,kind:'google-play-review'}],[{userId:OTHER,kind:'<img src=x onerror=bad()>'}]]){
  const f=fixture({handler:path=>Response.json(path.startsWith('/api/owner/users?')?users([person()]):campaign([],{excludedUserIds:[OTHER],excludedAccounts}))});try{
   f.open('ownerUsers');await until(()=>f.d.querySelector('[data-owner-user]'));f.open('ownerTesterCredits');await until(()=>status(f).textContent.includes('niet worden gecontroleerd'));assert.equal(f.d.querySelector('[data-tester-credit-submit]'),null);assert.equal(f.d.querySelector('img'),null);assert.equal(postCalls(f).length,0);
  }finally{f.close();}
 }
});
