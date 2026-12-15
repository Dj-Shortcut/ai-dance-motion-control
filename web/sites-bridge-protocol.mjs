import {isChatgptJobStatus} from './chatgpt-job-status.mjs';
import {sitesUsersPath} from './owner-users-query.mjs';
import {sitesAccountServicePath,ownerAccountServicePath} from './account-service-path.mjs';
import {START_PHOTO_BODY_MAX} from './native-start-photo.mjs';
export {sitesUsersPath} from './owner-users-query.mjs';
export {sitesAccountServicePath} from './account-service-path.mjs';
// Shared server-only protocol. The producer must derive `subject` exclusively
// from Sites-authenticated request context, never a browser/tool argument.
export const SITES_PROTOCOL='rig-sites-bridge-v1';
export const SITE_HEADER_NAMES=Object.freeze({site:'x-rig-sites-project',subject:'x-rig-sites-subject',time:'x-rig-sites-time',nonce:'x-rig-sites-nonce',digest:'x-rig-sites-body-sha256',signature:'x-rig-sites-signature'});
export const SIGNED_CONTENT_HEADERS=Object.freeze(['content-type','x-rig-asset-kind','x-rig-duration-seconds','x-rig-keep-sound','x-rig-start-seconds']);
export const SITES_BODY_MAX=16*1024*1024;
const WORKFLOW_UUID='[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}';
const workflowInput=new RegExp('^/api/workflow-inputs/'+WORKFLOW_UUID+'$');
const workflowMask=new RegExp('^/api/workflow-inputs/'+WORKFLOW_UUID+'/mask$');
const workflowClient=new RegExp('^/api/generations/'+WORKFLOW_UUID+'/client(?:/(source|clean|mask|output))?$');
const workflowAdvance=new RegExp('^/api/generations/'+WORKFLOW_UUID+'/client/advance$');
export function sitesWorkflowPath(path,method){
 if(typeof path!=='string'||path.includes('?')||path.includes('#'))return false;
 if(method==='GET')return workflowInput.test(path)||workflowClient.test(path);
 return method==='POST'&&(path==='/api/workflow-inputs/source'||workflowMask.test(path)||workflowAdvance.test(path)||workflowClient.test(path)&&path.endsWith('/output'));
}
// Keep the v1 canonical header array unchanged: old producers/consumers remain
// interoperable during rolling deployments. All input IDs are signed in the
// exact path and the digest covers the complete upload body.
export function sitesPreparationWrite(path,method){return method==='POST'&&(path==='/api/assets'||path==='/api/workflow-inputs/source'||workflowMask.test(path)||workflowClient.test(path)&&path.endsWith('/output'));}
export function sitesStartPhotoPath(path,method){return path==='/api/start-photo'&&['GET','POST'].includes(method);}
export function sitesTesterCodePath(path,method){return path==='/api/tester-credit-codes/redeem'&&method==='POST';}
export function sitesRequestBodyLimit(path,method){return method==='GET'?0:sitesSocialAuthPath(path,method)?(path.endsWith('/session')?16384:2048):sitesTesterCodePath(path,method)?256:sitesStartPhotoPath(path,method)?START_PHOTO_BODY_MAX:sitesInternalAccountActivityPath(path,method)?2048:workflowMask.test(path)?2*1024*1024:sitesPreparationWrite(path,method)?SITES_BODY_MAX:8192;}
// This path is for a server-derived platform profile. Sites' public browser API
// must explicitly refuse it even though its server producer can sign it.
export const SOCIAL_SERVICE_SUBJECT="rig:service:direct-login:v1";
export const sitesSocialAuthPath=(path,method)=>method==='POST'&&['/api/internal/social/session','/api/internal/social/consume-exchange','/api/internal/social/resolve','/api/internal/social/revoke','/api/internal/social/link-options','/api/internal/social/pilot-account'].includes(path);
export function sitesInternalAccountActivityPath(path,method){return method==='POST'&&path==='/api/internal/account-activity'}
export function sitesInternalNativeAuthorizationPath(path,method){return method==='POST'&&path==='/api/internal/native-auth/authorize';}
// Issued only after explicit consent on the Sites-authenticated connect page.
export function sitesInternalConnectorAuthorizationPath(path,method){return method==='POST'&&path==='/api/internal/connector-auth/authorize';}
const HASH=/^[a-f0-9]{64}$/,SITE=/^appgprj_[a-zA-Z0-9]{20,80}$/;
const hex=data=>Array.from(new Uint8Array(data),x=>x.toString(16).padStart(2,'0')).join('');
export const sitesDigest=async data=>hex(await crypto.subtle.digest('SHA-256',data));
export function sitesOrigin(value){try{const u=new URL(value);return u.protocol==='https:'&&u.origin===value&&!u.username&&!u.password?u.origin:null}catch{return null}}
// Browser payment routes only. A webhook is never an authenticated customer
// operation, and reconciliation is a write even though it reads provider state.
export function sitesPaymentPath(path,method){
 if(sitesGooglePlayPath(path,method))return true;
 if(typeof path!=='string'||path.includes('?')||path.includes('#'))return false;
 if(method==='GET')return ['/api/payments/packages','/api/payments/balance','/api/payments/orders','/api/payments/readiness','/api/payments/billing','/api/payments/support-requests'].includes(path)||/^\/api\/payments\/orders\/[A-Za-z0-9_-]{12,80}(?:\/(?:receipt|invoice))?$/.test(path)||/^\/api\/payments\/support-requests\/[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}\/confirmation$/.test(path);
 return method==='POST'&&(['/api/payments/create','/api/payments/support-requests'].includes(path)||/^\/api\/payments\/orders\/[A-Za-z0-9_-]{12,80}\/reconcile$/.test(path));
}
export function sitesGooglePlayPath(path,method){
 if(typeof path!=='string')return false;
 if(method==='GET')return path==='/api/payments/google-play/config'||new RegExp('^/api/payments/google-play/status(?:\\?intentId='+WORKFLOW_UUID+')?$').test(path);
 return method==='POST'&&['/api/payments/google-play/intents','/api/payments/google-play/confirm'].includes(path);
}
// Financial data remains owner-only in the private service. Keep its signed
// transport surface small and independent of video generation availability.
export function sitesFinancePath(path,method){
 if(method==='GET'&&path==='/api/owner/finance/funding')return true;
 if(typeof path!=='string')return false;
 if(method==='POST')return ['/api/owner/finance/expenses','/api/owner/finance/policy'].includes(path);
 return method==='GET'&&/^\/api\/owner\/finance(?:\?month=20[0-9]{2}-(?:0[1-9]|1[0-2]))?$/.test(path);
}
export function sitesAdministrationPath(path,method){
 if(typeof path!=='string')return false;
 if(['/api/owner/tester-credits','/api/owner/tester-credit-codes','/api/owner/credit-codes'].includes(path))return method==='GET'||method==='POST';
 if(ownerAccountServicePath(path,method))return true;
 if(sitesUsersPath(path,method))return true;
 if(method==='GET'&&/^\/api\/owner\/accounting\/(?:google-play|export\/google-play\.csv)(?:\?month=20\d{2}-(?:0[1-9]|1[0-2]))?$/.test(path))return true;
 if(method==='GET')return /^\/api\/owner\/invoices(?:\/export\.zip)?(?:\?month=20\d{2}-(?:0[1-9]|1[0-2]))?$/.test(path)||/^\/api\/owner\/invoices\/[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}\/pdf$/.test(path)||/^\/api\/owner\/accounting(?:\/export\/(?:purchases|credit-events|costs|estimates)\.csv)?(?:\?month=20\d{2}-(?:0[1-9]|1[0-2]))?$/.test(path)||['/api/owner/recovery','/api/owner/support'].includes(path);
 return method==='POST'&&(['/api/owner/accounting/documents','/api/owner/recovery/notes'].includes(path)||/^\/api\/owner\/recovery\/payments\/[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}\/adopt$/.test(path));
}
export function sitesOwnerSecurityPath(path,method){
 if(typeof path!=='string')return false;
 if(method==='GET')return path==='/api/owner/security'||/^\/api\/owner\/security\/registration\/[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(path);
 return method==='POST'&&['/api/owner/security/registration/options','/api/owner/security/registration/verify','/api/owner/security/verification/options'].includes(path);
}
export function sitesCustomerSecurityPath(path,method){
 if(typeof path!=='string')return false;
 if(method==='GET')return path==='/api/security';
 return method==='POST'&&['/api/security/registration/options','/api/security/registration/verify','/api/security/verification/options'].includes(path);
}
export function sitesVideoDraftPath(path,method){if(typeof path!=='string'||/[?#]/.test(path))return false;const id='[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';return method==='POST'&&path==='/api/video-drafts'||method==='GET'&&(new RegExp('^/api/generations/'+id+'/draft$').test(path)||new RegExp('^/api/video-drafts/'+id+'/assets/'+id+'$').test(path));}
export function sitesPath(path,method){
 if(typeof path!=='string'||path.length>1200||!path.startsWith('/')||path.startsWith('//')||/[#\\\r\n]/.test(path)||!['GET','POST'].includes(method))return false;
 let u;try{u=new URL(path,'https://rig.invalid')}catch{return false}
 if(u.origin!=='https://rig.invalid'||u.pathname+u.search!==path)return false;
 if(sitesPaymentPath(path,method))return true;
 if(sitesFinancePath(path,method))return true;
 if(sitesAdministrationPath(path,method))return true;
 if(sitesOwnerSecurityPath(path,method))return true;
 if(sitesCustomerSecurityPath(path,method))return true;
 if(sitesAccountServicePath(path,method))return true;
 if(isChatgptJobStatus(path,method))return true;
 if(sitesStartPhotoPath(path,method))return true;
 if(sitesTesterCodePath(path,method))return true;
 if(sitesWorkflowPath(path,method))return true;
 if(sitesVideoDraftPath(path,method))return true;
 if(sitesSocialAuthPath(path,method)||sitesInternalAccountActivityPath(path,method))return true;
 if(sitesInternalNativeAuthorizationPath(path,method))return true;
 if(sitesInternalConnectorAuthorizationPath(path,method))return true;
 if(method==='GET')return ['/api/session','/api/video-config','/api/video-config?promptEdit=1','/api/video-config?referencePair=1','/api/sponsor-invitations/status','/api/generations/recent'].includes(path)||u.pathname==='/api/estimate/fal'||/^\/api\/generations\/[A-Za-z0-9_-]{1,100}(?:\/video)?$/.test(path)||/^\/api\/generation-quotes\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(path);
 return ['/api/sponsor-invitations/redeem','/api/assets','/api/generation-quotes','/api/generations','/api/chatgpt/quote-approvals','/api/chatgpt/quote-approvals/consume','/api/generations/a5db90b7-7558-40bf-a013-2e121d056f2d/verify-gateway'].includes(path)||/^\/api\/generation-intents\/[A-Za-z0-9_-]{1,100}\/reconcile$/.test(path)||/^\/api\/generations\/[0-9a-f-]{36}\/verify-inputs$/.test(path);
}
export function sitesProtocolConfig(env){return Boolean(sitesOrigin(env.RIG_SITES_BRIDGE_ORIGIN)&&sitesOrigin(env.RIG_SITES_PRODUCER_ORIGIN)&&SITE.test(env.RIG_SITES_PROJECT_ID||'')&&HASH.test(env.RIG_SITES_BRIDGE_KEY||''))}
export function sitesCanonical({env,method,path,subjectHash,time,nonce,digest,headers}){
 return JSON.stringify([SITES_PROTOCOL,env.RIG_SITES_PROJECT_ID,env.RIG_SITES_PRODUCER_ORIGIN,env.RIG_SITES_BRIDGE_ORIGIN,method,path,subjectHash,time,nonce,digest,...SIGNED_CONTENT_HEADERS.map(name=>headers.get(name)||'')]);
}
export async function sitesHmac(key,value){
 if(!HASH.test(key||''))throw Error('Invalid bridge key');
 const bytes=Uint8Array.from(key.match(/../g),x=>parseInt(x,16)),cryptoKey=await crypto.subtle.importKey('raw',bytes,{name:'HMAC',hash:'SHA-256'},false,['sign']);
 return hex(await crypto.subtle.sign('HMAC',cryptoKey,new TextEncoder().encode(value)));
}
export async function signSitesBridgeRequest({env,subject,verifiedSubjectHash,path,method='GET',headers:inputHeaders={},body=new Uint8Array(),now=Date.now(),nonce=hex(crypto.getRandomValues(new Uint8Array(16)))}={}){
 const validIdentity=verifiedSubjectHash===undefined
  ?typeof subject==='string'&&subject.length>0&&subject.length<=512&&!/[\u0000-\u001f\u007f]/.test(subject)
  :subject===undefined&&typeof verifiedSubjectHash==='string'&&/^[a-f0-9]{64}$/.test(verifiedSubjectHash);
 if(!sitesProtocolConfig(env)||!validIdentity||!sitesPath(path,method)||!(body instanceof Uint8Array)||body.length>sitesRequestBodyLimit(path,method)||method==='GET'&&body.length||!Number.isSafeInteger(now)||now<0||!/^[a-f0-9]{32}$/.test(nonce))throw Error('Invalid Sites bridge request');
 const source=new Headers(inputHeaders),headers=new Headers();
 for(const name of SIGNED_CONTENT_HEADERS){const value=source.get(name);if(value!==null){if(value.length>256)throw Error('Invalid content header');headers.set(name,value)}}
 const subjectHash=verifiedSubjectHash??await sitesDigest(new TextEncoder().encode(env.RIG_SITES_PROJECT_ID+'\0'+subject)),time=String(now),digest=await sitesDigest(body);
 const signature=await sitesHmac(env.RIG_SITES_BRIDGE_KEY,sitesCanonical({env,method,path,subjectHash,time,nonce,digest,headers}));
 for(const [field,value]of Object.entries({site:env.RIG_SITES_PROJECT_ID,subject:subjectHash,time,nonce,digest,signature}))headers.set(SITE_HEADER_NAMES[field],value);
 if(method==='POST')headers.set('origin',env.RIG_SITES_PRODUCER_ORIGIN);
 return new Request(env.RIG_SITES_BRIDGE_ORIGIN+path,{method,headers,redirect:'manual',...(body.length?{body,duplex:'half'}:{})});
}
