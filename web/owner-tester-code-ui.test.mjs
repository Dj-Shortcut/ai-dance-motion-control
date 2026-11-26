import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {webcrypto} from 'node:crypto';
import {JSDOM} from 'jsdom';
const script=readFileSync(new URL('./frontend/multiuser/owner-administration.js',import.meta.url),'utf8');
const now=Date.parse('2026-11-26T12:00:00Z'),campaign='play-closed-20261125',proof={challengeId:'proof',credential:{id:'device'}};
const wait=async predicate=>{for(let i=0;i<150;i++){if(predicate())return;await new Promise(resolve=>setTimeout(resolve,5));}throw Error('Code UI did not settle');};
const later=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};};
const status=(codes=[],extras={})=>({campaign,amountCents:500,maxCodes:12,maxRecipients:13,budgetCents:6500,issuedCents:500,reservedCents:codes.filter(c=>c.state==='available').length*500,remainingCents:6000-codes.filter(c=>c.state==='available').length*500,remainingCodes:Math.min(12-codes.length,12-codes.filter(c=>c.state==='available').length),codes,...extras});
function fixture({read,write,verify}={}){
 const dom=new JSDOM('<button id="authLogout">Afmelden</button><main id="admin"></main>',{url:'https://rig.example.chatgpt.site/',runScripts:'outside-only'}),w=dom.window,d=w.document,calls=[],checks=[],copied=[];let active=true,records=[],changes=0;
 Object.defineProperty(w.crypto,'subtle',{value:webcrypto.subtle});w.TextEncoder=TextEncoder;
 Object.defineProperty(w.navigator,'clipboard',{value:{writeText:async value=>{copied.push(value);}}});
 w.rigNativeSite=true;w.rigSessionActive=()=>active;
 w.rigRequest=async(path,options={})=>{
  calls.push({path,options});assert.equal(path,'/api/owner/tester-credit-codes');
  if(options.method==='POST'){
   const body=JSON.parse(options.body);if(write)return write(body,records);
   records=[...records.filter(c=>c.codeId!==body.codeId),{codeId:body.codeId,version:1,lastIdempotencyKey:body.idempotencyKey,state:'available',createdAt:now,updatedAt:now,redeemedAt:null,userId:null}];
   return Response.json({recorded:true,codeId:body.codeId,amountCents:500,currency:'EUR',campaign,replayed:false,current:true,state:'available',version:1});
  }
  return read?read(records):Response.json(status(records));
 };
 w.rigOwnerVerification={prepare:async(operation,payload)=>{checks.push({operation,payload:{...payload}});return verify?verify():proof;},cancel:()=>{}};
 w.eval(script);w.rigOwnerAdministration.mount(d.querySelector('main'),{onChanged:()=>changes++});
 const panel=d.getElementById('ownerTesterCodes');
 return {w,d,panel,calls,checks,copied,get changes(){return changes;},stop(){active=false;},open(){panel.open=true;panel.dispatchEvent(new w.Event('toggle'));},submit(kind='new'){const button=d.querySelector('[data-code-issue="'+kind+'"]');assert.ok(button);button.form.dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));},close(){w.rigOwnerAdministration.dispose();w.close();}};
}
test('codes are opt-in and owner creation sends only the exact hash-bound device proof, with no automatic batch',async()=>{
 const f=fixture();try{
  assert.equal(f.calls.length,0);assert.equal(f.panel.open,false);f.open();await wait(()=>f.d.querySelector('[data-code-issue="new"]')?.disabled===false);
  assert.equal(f.calls.length,1);assert.equal(f.checks.length,0);f.submit();await wait(()=>f.d.querySelector('[data-tester-code-value]'));
  const raw=f.d.querySelector('[data-tester-code-value]').value;assert.match(raw,/^RIG-[A-F0-9]{32}$/);
  const posts=f.calls.filter(c=>c.options.method==='POST');assert.equal(posts.length,1);const body=JSON.parse(posts[0].options.body);
  assert.equal(f.checks[0].operation,'tester-code-issue');assert.deepEqual(body,{...f.checks[0].payload,verification:proof});assert.equal(body.amountCents,500);assert.equal(body.campaign,campaign);
  const expected=Buffer.from(await webcrypto.subtle.digest('SHA-256',new TextEncoder().encode(raw))).toString('hex');assert.equal(body.codeHash,expected);
  assert.ok(!JSON.stringify(f.calls).includes(raw));assert.equal(f.changes,1);assert.equal(f.d.querySelectorAll('[data-tester-code-id]').length,1);assert.match(f.panel.textContent,/volgende code op een andere dag/);
  f.d.querySelector('[data-copy-tester-code]').click();await wait(()=>f.copied.length===1);assert.deepEqual(f.copied,[raw]);
 }finally{f.close();}
});
test('rapid duplicate clicks wait for a single fresh owner confirmation and issue one reservation',async()=>{
 const gate=later(),f=fixture({verify:()=>gate.promise});try{f.open();await wait(()=>f.d.querySelector('[data-code-issue="new"]')?.disabled===false);f.submit();f.submit();await wait(()=>f.checks.length===1);f.submit();assert.equal(f.calls.filter(c=>c.options.method==='POST').length,0);gate.resolve(proof);await wait(()=>f.d.querySelector('[data-tester-code-value]'));assert.equal(f.checks.length,1);assert.equal(f.calls.filter(c=>c.options.method==='POST').length,1);}finally{f.close();}
});
test('uncertain issuance preserves the original code and idempotency key for explicit retry after a verified refresh',async()=>{
 let posts=0;const f=fixture({write:body=>{if(++posts===1)throw Error('Network interrupted');return Response.json({recorded:true,codeId:body.codeId,amountCents:500,currency:'EUR',campaign,replayed:true,current:false,state:'replaced',version:1});}});
 try{f.open();await wait(()=>f.d.querySelector('[data-code-issue="new"]')?.disabled===false);f.submit();await wait(()=>f.panel.textContent.includes('Vernieuw eerst'));assert.equal(f.d.querySelector('[data-tester-code-value]'),null);assert.equal(f.d.querySelector('[data-code-issue="retry"]').disabled,true);
  f.panel.querySelector('button').click();await wait(()=>f.d.querySelector('[data-code-issue="retry"]')?.disabled===false);f.submit('retry');await wait(()=>posts===2&&f.panel.textContent.includes('inmiddels gebruikt of vervangen'));
  const requests=f.calls.filter(c=>c.options.method==='POST').map(c=>JSON.parse(c.options.body));assert.equal(requests[0].idempotencyKey,requests[1].idempotencyKey);assert.equal(requests[0].codeId,requests[1].codeId);assert.equal(requests[0].codeHash,requests[1].codeHash);assert.equal(f.d.querySelector('[data-tester-code-value]'),null);
 }finally{f.close();}
});
test('unverified budgets, exhaustion and logout cannot expose a fresh code',async()=>{
 for(const data of [status([],{remainingCodes:13}),status([],{reservedCents:-500}),status([],{issuedCents:6501})]){
  const f=fixture({read:()=>Response.json(data)});try{f.open();await wait(()=>f.panel.textContent.includes('kon niet worden gecontroleerd'));assert.equal(f.d.querySelector('[data-code-issue]'),null);assert.equal(f.checks.length,0);}finally{f.close();}
 }
 const reserved=Array.from({length:12},(_,index)=>({codeId:'11111111-1111-4111-8111-'+String(index).padStart(12,'0'),lastIdempotencyKey:'22222222-2222-4222-8222-'+String(index).padStart(12,'0'),version:1,state:'available',createdAt:now,updatedAt:now,redeemedAt:null,userId:null}));
 const exhausted=fixture({read:()=>Response.json(status(reserved))});try{exhausted.open();await wait(()=>exhausted.panel.textContent.includes('Alle codeplaatsen'));assert.equal(exhausted.d.querySelector('[data-code-issue="new"]'),null);assert.equal(exhausted.d.querySelectorAll('[data-code-issue]').length,12);assert.equal(exhausted.checks.length,0);}finally{exhausted.close();}
 const pending=later(),f=fixture({verify:()=>pending.promise});try{f.open();await wait(()=>f.d.querySelector('[data-code-issue="new"]')?.disabled===false);f.submit();await wait(()=>f.checks.length===1);f.d.getElementById('authLogout').click();pending.resolve(proof);await new Promise(r=>setTimeout(r,25));assert.equal(f.calls.filter(c=>c.options.method==='POST').length,0);assert.equal(f.d.getElementById('admin').children.length,0);}finally{f.close();}
});

test('replacing an unused code uses a fresh proof and secret but keeps its single reserved place',async()=>{
 const f=fixture({write:(body,rows)=>{const previous=rows.find(row=>row.codeId===body.codeId),version=(previous?.version??0)+1,row={codeId:body.codeId,lastIdempotencyKey:body.idempotencyKey,version,state:'available',createdAt:previous?.createdAt??now,updatedAt:now,redeemedAt:null,userId:null};rows.splice(0,rows.length,row);return Response.json({recorded:true,codeId:body.codeId,amountCents:500,currency:'EUR',campaign,replayed:false,current:true,state:'available',version});}});
 try{f.open();await wait(()=>f.d.querySelector('[data-code-issue="new"]')?.disabled===false);f.submit();await wait(()=>f.d.querySelector('[data-tester-code-value]'));const first=f.d.querySelector('[data-tester-code-value]').value,id=f.checks[0].payload.codeId;
  await wait(()=>f.d.querySelector('[data-code-issue="'+id+'"]')?.disabled===false);f.submit(id);await wait(()=>f.checks.length===2&&f.d.querySelector('[data-tester-code-value]')?.value!==first);
  assert.equal(f.checks[1].payload.codeId,id);assert.notEqual(f.checks[1].payload.idempotencyKey,f.checks[0].payload.idempotencyKey);assert.notEqual(f.checks[1].payload.codeHash,f.checks[0].payload.codeHash);assert.equal(f.d.querySelectorAll('[data-tester-code-id]').length,1);assert.match(f.panel.textContent,/5,00 gereserveerd/);assert.ok(!JSON.stringify(f.calls).includes(first));
 }finally{f.close();}
});
