import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {gzipSync} from 'node:zlib';
import {providerText,providerJSON,providerInputValidation,providerBillingRejection,isProviderBillingRejection,historicalFailureCode,providerSubmissionRejection,isProviderSubmissionRejection,completedStatusFailure} from './provider-response.mjs';

test('provider metadata enforces a streaming byte limit and does not trust content-length',async()=>{
 assert.deepEqual(await providerJSON(Response.json({request_id:'ok'}),{limit:128}),{request_id:'ok'});
 let canceled=false;
 const stream=new ReadableStream({pull(c){c.enqueue(new Uint8Array(129));},cancel(){canceled=true}});
 await assert.rejects(providerText(new Response(stream,{headers:{'content-length':'1'}}),{limit:128}));
 assert.equal(canceled,true);
 await assert.rejects(providerText(new Response('x',{headers:{'content-length':'129'}}),{limit:128}));
 await assert.rejects(providerText(new Response(new Uint8Array([255])),{limit:128}));
});
test('a stalled provider body is canceled on the request deadline',async()=>{
 let canceled=false;
 const stream=new ReadableStream({pull(){return new Promise(()=>{})},cancel(){canceled=true}});
 const controller=new AbortController();const read=providerText(new Response(stream),{signal:controller.signal});
 controller.abort();await assert.rejects(read,/timeout/);assert.equal(canceled,true);
});

test('an already expired signal rejects even when the full body is immediately readable',async()=>{
 const controller=new AbortController();controller.abort();
 await assert.rejects(providerText(new Response('{"request_id":"ok"}'),{signal:controller.signal}),/timeout/);
});
test('expiration while the final chunk is delivered cannot produce a successful result',async()=>{
 const controller=new AbortController();
 const stream=new ReadableStream({pull(c){c.enqueue(new TextEncoder().encode('{"request_id":"ok"}'));controller.abort();c.close()}});
 await assert.rejects(providerText(new Response(stream),{signal:controller.signal}),/timeout/);
});
test('only explicitly bounded inline validation errors may contain a large echoed input, with the same exact terminal checks',async()=>{
 const body={request_id:'same-request',detail:[{loc:['body'],type:'input_value_error',msg:'Failed to access the input file. Please ensure the URL is publicly accessible and in a supported format.',input:'data:video/mp4;base64,'+'A'.repeat(100000)}]};
 const response=(b=body)=>Response.json(b,{status:422});
 assert.equal(await providerInputValidation(response(),{requestId:'same-request'}),false);
 assert.equal(await providerInputValidation(response(),{requestId:'same-request',allowInlineEcho:true}),'provider_input_unavailable');
 assert.equal(await providerInputValidation(response(),{requestId:'different',allowInlineEcho:true}),false);
 assert.equal(await providerInputValidation(response({...body,detail:[{...body.detail[0],msg:'Unknown failure'}]}),{requestId:'same-request',allowInlineEcho:true}),'provider_input_rejected');
 assert.equal(await providerInputValidation(response({...body,detail:[{...body.detail[0],input:'A'.repeat(8*1024*1024)}]}),{requestId:'same-request',allowInlineEcho:true}),false);
});

const billingDetail='User is locked. Reason: Exhausted balance. Top up your balance at fal.ai/dashboard/billing';
const billingIdentity={userId:'owner-of-request',jobId:'bound-dispatch'};
test('only the complete observed Fal billing refusal creates a non-forgeable owner-and-dispatch-bound proof',async()=>{
 const proof=await providerBillingRejection(Response.json({detail:billingDetail},{status:403}),billingIdentity);
 assert.equal(isProviderBillingRejection(proof,billingIdentity),true);
 assert.equal(isProviderBillingRejection({...proof},billingIdentity),false);
 assert.equal(isProviderBillingRejection(proof,{...billingIdentity,userId:'another-owner'}),false);
 assert.equal(isProviderBillingRejection(proof,{...billingIdentity,jobId:'another-dispatch'}),false);
});
test('status-only, redirected, malformed, oversized and accepted-request responses never authorize billing refunds',async()=>{
 const cases=[
  Response.json({detail:billingDetail},{status:402}),Response.json({detail:billingDetail},{status:500}),
  Response.json({detail:billingDetail}),Response.json({detail:'Insufficient credits'},{status:403}),
  Response.json({detail:billingDetail,request_id:'accepted-id'},{status:403}),Response.json({detail:billingDetail,type:'unverified-type'},{status:403}),
  new Response(JSON.stringify({detail:billingDetail}),{status:403,headers:{'content-type':'text/html'}}),
  new Response('{"detail":',{status:403,headers:{'content-type':'application/json'}}),
  Response.json({detail:billingDetail+' '.repeat(2048)},{status:403}),
  new Response(JSON.stringify({detail:billingDetail}),{status:403,headers:{'content-type':'application/json','content-length':'1'}}),
 ];
 const redirected=Response.json({detail:billingDetail},{status:403});Object.defineProperty(redirected,'redirected',{value:true});cases.push(redirected);
 for(const response of cases)assert.equal(await providerBillingRejection(response,billingIdentity),null);
 let canceled=false;const stream=new ReadableStream({pull(){return new Promise(()=>{})},cancel(){canceled=true}}),controller=new AbortController();
 const pending=providerBillingRejection(new Response(stream,{status:403,headers:{'content-type':'application/json'}}),{...billingIdentity,signal:controller.signal});
 controller.abort();assert.equal(await pending,null);assert.equal(canceled,true);
});

test('history recovery requires one finished 422 or 504 for the exact model and UUID, without reading payloads',async()=>{
 const requestId=crypto.randomUUID(),model='fal-ai/kling-video/v3/pro/motion-control',signal=AbortSignal.timeout(10000);
 const row={request_id:requestId,endpoint_id:model,status_code:422,sent_at:'2025-01-01T10:00:00.000Z',started_at:'2025-01-01T10:00:00.100Z',ended_at:'2025-01-01T10:00:01.234Z'};
 const page={items:[row],has_more:false,next_cursor:null};
 const check=async response=>historicalFailureCode({falKey:'fixture',model,requestId,signal,fetchImpl:async (input,options)=>{
  const url=new URL(input);
  assert.equal(url.origin+url.pathname,'https://api.fal.ai/v1/models/requests/by-endpoint');
  assert.deepEqual(Object.fromEntries(url.searchParams),{endpoint_id:model,request_id:requestId,limit:'2'});
  assert.equal(options.headers.Authorization,'Key fixture');
  assert.equal(options.method,'GET');assert.equal(options.redirect,'manual');assert.equal(options.credentials,'omit');
  return response;
 }});
 for(const [code,reason] of [[422,'provider_input_rejected'],[504,'provider_timeout']]){
  const item={...row,status_code:code},proof={...page,items:[item]};
  assert.equal(await check(Response.json(proof)),reason);
  for(const changes of [{items:[]},{items:[item,item]},{has_more:true},{next_cursor:'more'}]){
   assert.equal(await check(Response.json({...proof,...changes})),null);
  }
  for(const changes of [{request_id:crypto.randomUUID()},{endpoint_id:model+'/another'},{status_code:200},{status_code:503},{status_code:String(code)},{status_code:null},{ended_at:null},{ended_at:'invalid'},{ended_at:'2099-01-01T00:00:00Z'},{started_at:'2024-01-01T00:00:00Z'},{sent_at:null}]){
   assert.equal(await check(Response.json({...proof,items:[{...item,...changes}]})),null);
  }
  for(const status of [302,401,403,404,429,500,504])assert.equal(await check(Response.json(proof,{status})),null);
  assert.equal(await check(new Response(JSON.stringify(proof),{headers:{'Content-Type':'text/plain'}})),null);
 }
 await assert.rejects(check(Response.json({...page,extra:'x'.repeat(8192)})),/too large/);
 await assert.rejects(check(new Response('{',{headers:{'Content-Type':'application/json'}})));
});

test('Fal validation fields are localized without storing quoted inputs, messages or URLs',async()=>{
 const detail=(type,loc=['body'])=>({type,loc,msg:'Private input URL: https://private.invalid/file',input:{reference_image_urls:['secret']}});
 const reason=async entries=>providerInputValidation(Response.json({detail:entries},{status:422}),{requestId:'accepted'});
 assert.equal(await reason([detail('content_policy_violation',['body','prompt'])]),'provider_content_policy');
 assert.equal(await reason([detail('new_error',['body','image_urls',0])]),'provider_image_rejected');
 assert.equal(await reason([detail('new_error',['body','video_urls',1])]),'provider_video_rejected');
 assert.equal(await reason([detail('string_too_long',['body','prompt'])]),'provider_prompt_rejected');
 assert.equal(await reason([detail('input_value_error'),detail('image_too_large')]),'provider_image_too_large');
 assert.equal(await reason([detail('image_too_large'),{}]),false);
});
test('only an unaccepted, direct, well-formed Fal 422 provides proof tied to the exact submission',async()=>{
 const detail=[{type:'unsupported_video_format',msg:'Format unsupported',loc:['body','video_url']}];
 const identity={userId:'user1',jobId:'job1'};
 const proof=await providerSubmissionRejection(Response.json({detail},{status:422}),identity);
 assert.equal(proof.code,'provider_video_format');assert.ok(isProviderSubmissionRejection(proof,identity));
 assert.equal(isProviderSubmissionRejection({...proof},identity),false);assert.equal(isProviderSubmissionRejection(proof,{...identity,jobId:'job2'}),false);
 for(const extra of [{request_id:'accepted'},{status:'IN_QUEUE'},{response_url:'https://private.invalid/'}]){
  assert.equal(await providerSubmissionRejection(Response.json({detail,...extra},{status:422}),identity),null);
 }
});
test('a timeout of RIG’s poll stays unresolved; a matching finished request can carry Fal’s own timeout reason',async()=>{
 const options={signal:AbortSignal.timeout(500),requestId:'accepted',fetchResult:async()=>{throw Error('Network timeout')}};
 const done={status:'COMPLETED',request_id:options.requestId};
 assert.equal(await completedStatusFailure({...done,error_type:'request_timeout'},options),'provider_timeout');
 assert.equal(await completedStatusFailure({...done,error:'Reported failure'},options),'provider_failed');
 assert.equal(await completedStatusFailure({...done,error_type:{}},options),null);
 const typed={...options,fetchResult:async()=>new Response(null,{status:504,headers:{'X-Fal-Error-Type':'request_timeout'}})};
 assert.equal(await completedStatusFailure({...done,error:'Request failed'},typed),'provider_timeout');
 assert.equal(await completedStatusFailure({...done,error:'Request failed',request_id:'different'},typed),null);
 assert.equal(await completedStatusFailure({...done,status:'IN_PROGRESS',error:'Request failed'},typed),null);
 assert.equal(await completedStatusFailure(done,typed),null);
});

const klingMotion='fal-ai/kling-video/v3/pro/motion-control';
const klingSubject='Image recognition failed. Please make sure your image meets the requirements. Error: No complete upper body detected in the image; ensure the upper body is clearly visible.';
const klingDetail={type:'input_value_error',loc:['body'],msg:klingSubject};

test('a fetched gzip result keeps the exact reason, request identity and decompressed size limit',async()=>{
 const requestId='accepted-kling',model=klingMotion;
 const server=createServer((req,res)=>{
  const error=req.url==='/oversize'?{...klingDetail,input:'A'.repeat(70000)}:klingDetail;
  const direct=req.url==='/submission';
  const output={...(!direct?{request_id:requestId}:{}),detail:[error]};
  const bytes=gzipSync(JSON.stringify(output));
  res.writeHead(422,{'Content-Type':'application/json','Content-Encoding':'gzip','Content-Length':bytes.length});
  res.end(bytes);
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const get=path=>fetch('http://127.0.0.1:'+server.address().port+path);
 try{
  const result=await get('/result');
  assert.notEqual(Number(result.headers.get('content-length')),(await result.clone().arrayBuffer()).byteLength);
  assert.equal(await providerInputValidation(result,{requestId,model}),'provider_subject_not_detected');
  assert.equal(await providerInputValidation(await get('/result'),{requestId:'other',model}),false);
  assert.equal(await providerInputValidation(await get('/oversize'),{requestId,model}),false);
  assert.equal(await providerSubmissionRejection(await get('/submission'),{userId:'u',jobId:'job',model}),null);
  const wrongLength=Response.json({detail:[klingDetail]},{status:422,headers:{'content-length':'1','content-encoding':'identity'}});
  assert.equal(await providerInputValidation(wrongLength,{requestId,model}),false);
 }finally{await new Promise(resolve=>server.close(resolve));}
});

test('a verified completed status can retain an exact model-specific reason when the result expires',async()=>{
 const options={requestId:'accepted-kling',model:klingMotion,signal:AbortSignal.timeout(1000),fetchResult:async()=>new Response(null,{status:404})};
 const status={status:'COMPLETED',request_id:options.requestId,error:klingSubject,error_type:'bad_request'};
 for(const model of [klingMotion,'fal-ai/kling-video/v2.6/pro/motion-control']){
  assert.equal(await completedStatusFailure(status,{...options,model}),'provider_subject_not_detected');
 }
 assert.equal(await completedStatusFailure({...status,error:klingSubject+' private details'},options),'provider_input_rejected');
 assert.equal(await completedStatusFailure(status,{...options,model:'other/model'}),'provider_input_rejected');
 for(const invalid of [{request_id:'different'},{request_id:undefined},{status:'IN_PROGRESS'}]){
  assert.equal(await completedStatusFailure({...status,...invalid},options),null);
 }
 const structured={detail:[{type:'video_duration_too_short',loc:['body','video_url'],msg:'A more specific result'}]};
 assert.equal(await completedStatusFailure(status,{...options,fetchResult:async()=>Response.json(structured,{status:422})}),'provider_video_too_short');
});
