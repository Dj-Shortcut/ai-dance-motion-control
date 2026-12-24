import {KLING_MOTION_V26_PRO, KLING_MOTION_V3_PRO} from './motion-subject.mjs';
import {RECAST_MODEL} from './recast-contract.mjs';
import {validationFailureCode,statusFailureCode} from './generation-failure.mjs';

// Bound untrusted provider metadata independently of Content-Length and cancel
// stalled readers on the same deadline as the request. Error bodies remain
// forbidden except caller-explicit 422 validation or 403 billing rejection
// checks. Neither status alone proves a safe refund.
export async function providerText(response,{signal,limit=65536,acceptedStatus}={}){
 if((!response.ok && !([403,422].includes(acceptedStatus) && response.status===acceptedStatus)) || !response.body)throw Error('Provider unavailable');
 const declared=response.headers.get('content-length');
 if(declared!==null && (!/^\d+$/.test(declared)||Number(declared)>limit)){
  void response.body.cancel().catch(()=>{});throw Error('Provider response too large');
 }
 const reader=response.body.getReader(),chunks=[];let length=0;
 const abort=()=>{void reader.cancel().catch(()=>{})};
 let onAbort;
 const checkDeadline=()=>{if(signal?.aborted)throw Error('Provider timeout')};
 try{
  checkDeadline();
  const deadline=signal && new Promise((_,reject)=>{
   onAbort=()=>reject(Error('Provider timeout'));
   signal.addEventListener('abort',onAbort,{once:true});
  });
  for(;;){
   const read=reader.read();const {done,value}=await (deadline?Promise.race([read,deadline]):read);
   checkDeadline();
   if(done)break;
   if(!(value instanceof Uint8Array))throw Error('Invalid provider response');
   length+=value.byteLength;if(length>limit)throw Error('Provider response too large');chunks.push(value);
  }
  checkDeadline();
  const bytes=new Uint8Array(length);let offset=0;
  for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength}
  const text=new TextDecoder('utf-8',{fatal:true}).decode(bytes);
  checkDeadline();
  return text;
 }catch(error){abort();throw error}finally{if(onAbort)signal.removeEventListener('abort',onAbort);try{reader.releaseLock()}catch{}}
}
export async function providerJSON(response,options){return JSON.parse(await providerText(response,options))}

const billingRejections=new WeakSet(),ID=/^[A-Za-z0-9_-]{1,100}$/;
// Fal rejects locked accounts before accepting a queue request (FAQ), and the
// precise 403 JSON below is recorded in fal-ai/fal#1147, resolved by Fal staff.
// https://fal.ai/docs/documentation/model-apis/faq
// https://github.com/fal-ai/fal/issues/1147
// A generic 402, 403, timeout, prose match or accepted request ID is NOT proof.
// Caller must use the direct response to its fixed authenticated queue POST.
export async function providerBillingRejection(response,{signal,userId,jobId}={}){
 if(!ID.test(userId||'')||!ID.test(jobId||'')||response.status!==403||response.redirected||!/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type')||''))return null;
 let text,data;try{text=await providerText(response,{signal,acceptedStatus:403,limit:2048});data=JSON.parse(text);}catch{return null;}
 const length=response.headers.get('content-length');if(length!==null&&Number(length)!==new TextEncoder().encode(text).length)return null;
 if(!data||Array.isArray(data)||typeof data!=='object'||Object.keys(data).length!==1||data.detail!=='User is locked. Reason: Exhausted balance. Top up your balance at fal.ai/dashboard/billing')return null;
 const proof=Object.freeze({code:'provider_billing_locked',userId,jobId});billingRejections.add(proof);return proof;
}
export function isProviderBillingRejection(proof,{userId,jobId}={}){return Boolean(proof&&billingRejections.has(proof)&&proof.userId===userId&&proof.jobId===jobId);}

const klingSubjectMessage='Image recognition failed. Please make sure your image meets the requirements. Error: No complete upper body detected in the image; ensure the upper body is clearly visible.';
const subjectMessageByModel=new Map([
 [RECAST_MODEL,'None of the reference images shows a person to put in the video. Recast replaces people: each reference image must show the person who takes a place in the video.'],
 [KLING_MOTION_V3_PRO,klingSubjectMessage],
 [KLING_MOTION_V26_PRO,klingSubjectMessage]
]);
function reportedMissingSubject(model,message){
 return typeof message==='string' && subjectMessageByModel.get(model)===message;
}

// Only trust a structured error on the direct queue submission or the owned
// completed request's fixed result URL. Never persist Fal's echoed input or text.
async function validationReason(response, {signal, requestId, allowInlineEcho, model}) {
 if(response.status!==422 || response.redirected || !/^(?:application\/json|application\/problem\+json)(?:\s*;|$)/i.test(response.headers.get('content-type')||''))return false;
 let data;
 try {
  const body=await providerText(response,{signal,acceptedStatus:422,limit:allowInlineEcho===true?8*1024*1024:65536});
  const declared=response.headers.get('content-length');
  // Fetch decodes these representations before exposing the body. On a polled
  // result Content-Length still measures the compressed bytes on the wire.
  // providerText enforces the size limit on both declared and decoded bytes.
  const encoding=response.headers.get('content-encoding')?.trim().toLowerCase();
  const decodedPoll=requestId!==undefined && ['gzip','br','deflate'].includes(encoding);
  if(!decodedPoll && declared!==null && Number(declared)!==new TextEncoder().encode(body).byteLength)return false;
  data=JSON.parse(body);
 }catch{return false;}
 if(!data || typeof data!=='object' || Array.isArray(data))return false;
 if(requestId===undefined){
  if(Object.keys(data).length!==1 || !Object.hasOwn(data,'detail'))return false;
 }else if(data.request_id!==undefined && data.request_id!==requestId)return false;
 const entries=data.detail;
 if(!Array.isArray(entries) || !entries.length || entries.length>64)return false;
 const valid=entries.every(d=>d && typeof d==='object' && Array.isArray(d.loc) && d.loc[0]==='body' &&
   d.loc.every(x=>typeof x==='string'||Number.isSafeInteger(x)) &&
   typeof d.type==='string' && /^[a-z][a-z0-9_.]{0,79}$/.test(d.type) && typeof d.msg==='string' && d.msg.trim().length>0);
 if(!valid)return false;
 const reasons=entries.map(d=>{
  if(model===RECAST_MODEL && d.type==='value_error' && d.loc.length===2 && d.loc[1]==='reference_image_urls' && reportedMissingSubject(model,d.msg))return 'provider_subject_not_detected';
  if(d.type==='input_value_error' && d.loc.length===1){
   if(d.msg==='Failed to access the input file. Please ensure the URL is publicly accessible and in a supported format.')return 'provider_input_unavailable';
   if(model!==RECAST_MODEL && reportedMissingSubject(model,d.msg))return 'provider_subject_not_detected';
  }
  return validationFailureCode(d);
 });
 return reasons.find(r=>r!=='provider_input_rejected') || 'provider_input_rejected';
}

export async function providerInputValidation(response,options={}) {
 if(!ID.test(options.requestId||''))return false;
 return validationReason(response,options);
}

// A matching COMPLETED status establishes finality; a separate result read
// can still provide the actionable reason. Never return free-form status text.
export async function completedStatusFailure(status,{fetchResult,signal,requestId,allowInlineEcho,model,lookupFailure}){
 if(!ID.test(requestId||'') || status?.status!=='COMPLETED' || status.request_id!==requestId)return null;
 const typed=statusFailureCode(status.error_type);
 const errorTypePresent=typeof status.error_type==='string' && /^[a-z][a-z0-9_]{0,79}$/.test(status.error_type);
 if(!errorTypePresent && (typeof status.error!=='string' || !status.error.trim()))return null;
 if(typed && typed!=='provider_input_rejected')return typed;
 const fallback=reportedMissingSubject(model,status.error)?'provider_subject_not_detected':typed || 'provider_failed';
 const deadline=AbortSignal.any([signal,AbortSignal.timeout(5000)]);
 try {
  const response=await fetchResult(deadline);
  try {
   // The matching completed error above already proves failure. Fal's typed
   // result header can refine its reason, never prove failure on its own.
   if(fallback==='provider_failed' && [404,504].includes(response.status)){
    if(response.status===504 && !response.redirected && statusFailureCode(response.headers.get('x-fal-error-type'))==='provider_timeout')return 'provider_timeout';
    if(lookupFailure)return await lookupFailure(deadline) || fallback;
   }
   return await providerInputValidation(response,{signal:deadline,requestId,allowInlineEcho,model}) || fallback;
  }
  finally {if(!response.bodyUsed)void response.body?.cancel().catch(()=>{});}
 }catch{return fallback;}
}

const inputRejections=new WeakSet();
export async function providerSubmissionRejection(response,{signal,userId,jobId,model}={}) {
 if(response.status!==422)return providerBillingRejection(response,{signal,userId,jobId});
 if(!ID.test(userId||'')||!ID.test(jobId||''))return null;
 const code=await validationReason(response,{signal,model});
 if(!code)return null;
 const proof=Object.freeze({code,userId,jobId});
 inputRejections.add(proof);
 return proof;
}

export function isProviderSubmissionRejection(proof,identity) {
 return isProviderBillingRejection(proof,identity) || Boolean(proof && inputRejections.has(proof) && proof.userId===identity.userId && proof.jobId===identity.jobId);
}

// The model and request ID come from the owned job and its immutable quote.
// Ask for metadata only. Neither a missing result nor a gateway 504 proves a terminal failure.
// https://fal.ai/docs/platform-apis/v1/models/requests/by-endpoint
export async function historicalFailureCode({fetchImpl, falKey, model, requestId, signal}) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(requestId)) return null;
  const url = new URL('https://api.fal.ai/v1/models/requests/by-endpoint');
  url.search = new URLSearchParams({endpoint_id: model, request_id: requestId, limit: '2'}).toString();
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(5000)]);
  const response = await fetchImpl(url.href, {
    method: 'GET', redirect: 'manual', credentials: 'omit', signal: deadline,
    headers: {Authorization: `Key ${falKey}`, Accept: 'application/json'}
  });
  if (response.status !== 200 || response.redirected || !/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type') || '')) return null;

  const page = await providerJSON(response, {signal: deadline, limit: 8192});
  if (page?.has_more !== false || page.next_cursor !== null || !Array.isArray(page.items) || page.items.length !== 1) return null;
  const row = page.items[0];
  if (row?.request_id !== requestId || row.endpoint_id !== model || ![422,504].includes(row.status_code)) return null;

  const timestamps = [row.sent_at, row.started_at, row.ended_at];
  const withTimezone = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;
  if (!timestamps.every(value => typeof value === 'string' && withTimezone.test(value))) return null;
  const [sent, started, ended] = timestamps.map(value => Date.parse(value));
  if (!(sent <= started && started <= ended && ended <= Date.now())) return null;
  return row.status_code === 504 ? 'provider_timeout' : 'provider_input_rejected';
}
