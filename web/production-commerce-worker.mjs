import {handleSocialStoreRequest} from './social-private.mjs';
import {isChatgptJobStatus,readChatgptJobStatus} from './chatgpt-job-status.mjs';
// Runs exclusively inside the existing private worker. Production and test
// identities, nonces and money remain in different physical D1 databases.
import {authenticateProductionSites} from './production-bridge-auth.mjs';
import {createProductionPayment} from './production-payment.mjs';
import {createProductionGenerationContext} from './production-generation-context.mjs';
import {createProductionVideoService} from './production-video-service.mjs';
import {createDurableMediaLease} from './durable-media-lease.mjs';
import {createChatgptApprovals} from './rig-chatgpt-approvals.mjs';
import {handleProviderInput} from './rig-provider-inputs.mjs';
import {d1Limit} from './router.mjs';
import {handleProductionInvitation} from './production-invitation.mjs';
import {validateProductionTenant} from './production-tenant.mjs';
import {handleOwnerFinance} from './owner-finance.mjs';
import {handleOwnerSecurity} from './owner-security.mjs';
import {handleCustomerSecurity} from './customer-security.mjs';
import {handleOwnerAccounting,handleOwnedPaymentReceipt} from './accounting-export.mjs';
import {handleOwnerRecovery} from './owner-recovery.mjs';
import {handleCustomerSupport,ownerSupportCases} from './customer-support.mjs';
import {handleInvoiceRoute} from './invoice-delivery.mjs';
import {handlePurchaseBilling} from './purchase-billing.mjs';
import {handleOwnerUsers,handleAccountActivity} from './owner-users.mjs';
import {handleOwnerTesterCredits} from './owner-test-credit.mjs';
import {handleOwnerTesterCreditCodes,handleTesterCreditCodeRedeem} from './tester-credit-codes.mjs';
import {handleOwnerCreditCodes} from './owner-credit-codes.mjs';
import {createGooglePlayCommerce,GOOGLE_PLAY_RTND_PATH} from './google-play-commerce.mjs';
import {handleGooglePlayAccounting} from './google-play-accounting.mjs';
import {handleNativeApi} from './native-api.mjs';
import {handleAccountServiceRequest,handleOwnerAccountServiceRequests} from './account-service-requests.mjs';
import {sitesAccountServicePath,ACCOUNT_SERVICE_OWNER_PATH} from './account-service-path.mjs';
import {issueNativeAuthorization} from './native-auth.mjs';
import {handleConnectorApi,connectorPath,connectorEnabled} from './connector-api.mjs';
import {connectorPolicy} from './social-policy.mjs';
import {CONNECTOR_CLIENTS,issueConnectorAuthorization} from './connector-oauth.mjs';
import {sitesStartPhotoPath} from './sites-bridge-protocol.mjs';
import {handleNativeStartPhoto} from './native-start-photo.mjs';
const json=(data,status=200)=>Response.json(data,{status,headers:{'cache-control':'no-store','x-content-type-options':'nosniff'}});
const unavailable=()=>json({error:'RIG-tegoed is tijdelijk niet beschikbaar.'},503);
async function readJSON(req){
 if(!/^application\/json(?:\s*;|$)/i.test(req.headers.get('content-type')||''))return null;
 const length=req.headers.get('content-length');if(length!==null&&(!/^\d+$/.test(length)||Number(length)>8192))return null;
 const reader=req.body?.getReader();if(!reader)return null;let size=0;const parts=[];
 try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>8192)return null;parts.push(value)}const bytes=new Uint8Array(size);let i=0;for(const p of parts){bytes.set(p,i);i+=p.length}const data=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));return data&&typeof data==='object'&&!Array.isArray(data)?data:null}catch{return null}finally{void reader.cancel().catch(()=>{})}
}
export function createProductionCommerceWorker({network=fetch,videoFactory=createProductionVideoService,orderAdmission,coverageReader,googlePlay=createGooglePlayCommerce({network})}={}){
 const payments=createProductionPayment({transport:network,orderAdmission,coverageReader});
 async function dispatch(req,env){
  let authenticated;
  try{
   if(req.url===env.RIG_PRODUCTION_WEBHOOK_URL)return payments.webhook(req,env);
   const u=new URL(req.url);
   if(u.pathname.startsWith('/api/internal/social/'))return handleSocialStoreRequest(req,env);
   if(u.pathname==='/api/native'||u.pathname.startsWith('/api/native/')){
    const mapped=await validateProductionTenant(env);if(!mapped)return unavailable();
    return await handleNativeApi(req,env,{db:mapped.DB,dispatch,network});
   }
   if(sitesStartPhotoPath(u.pathname+u.search,req.method)){
    const mapped=await validateProductionTenant(env);if(!mapped)return unavailable();
    authenticated=await authenticateProductionSites(req,env,{allowStartPhoto:true});
    if(!authenticated)return json({error:'Meld je aan bij RIG.'},401);
    return await handleNativeStartPhoto(authenticated.request,env,{db:mapped.DB,session:authenticated,network});
   }
   if(connectorPath(u.pathname+u.search,req.method)){
    if(!connectorEnabled(env))return json({error:'Niet gevonden.'},404);
    const mapped=await validateProductionTenant(env);if(!mapped)return unavailable();
    return await handleConnectorApi(req,env,{db:mapped.DB,dispatch});
   }
   if(u.pathname==='/api/internal/connector-auth/authorize'){
    const {mode,pilotUserId}=connectorPolicy(env);
    if(mode==='off')return json({error:'Niet gevonden.'},404);
    const mapped=await validateProductionTenant(env);if(!mapped)return unavailable();
    authenticated=await authenticateProductionSites(req,env,{allowConnectorAuthorization:true,existingIdentityOnly:Boolean(pilotUserId)});
    if(!authenticated)return json({error:'Meld je aan bij RIG.'},401);
    if(pilotUserId && authenticated.userId!==pilotUserId)return json({error:'Niet gevonden.'},404);
    if(await d1Limit({env:mapped,category:'customer-security',userId:authenticated.userId,method:'POST'})!==true)return json({error:'Te veel aanvragen.'},429);
    const data=await readJSON(authenticated.request);
    if(!data||Object.keys(data).length!==(pilotUserId?4:3)||typeof data.challenge!=='string'||typeof data.clientId!=='string'||typeof data.redirectUri!=='string')return json({error:'Controleer je aanvraag.'},400);
    if(pilotUserId && (data.pilotUserId!==pilotUserId || data.clientId!==CONNECTOR_CLIENTS.hosted))return json({error:'Niet gevonden.'},404);
    const result=await issueConnectorAuthorization(mapped.DB,{siteId:authenticated.siteId,subjectHash:authenticated.subjectHash,userId:authenticated.userId,challenge:data.challenge,clientId:data.clientId,redirectUri:data.redirectUri});
    return result?json(result,201):json({error:'Deze koppeling kon niet worden klaargezet.'},409);
   }
   if(u.pathname==='/api/internal/native-auth/authorize'){
    const mapped=await validateProductionTenant(env);if(!mapped)return unavailable();
    authenticated=await authenticateProductionSites(req,env,{allowNativeAuthorization:true});
    if(!authenticated)return json({error:'Meld je aan bij RIG.'},401);
    if(await d1Limit({env:mapped,category:'customer-security',userId:authenticated.userId,method:'POST'})!==true)return json({error:'Te veel aanvragen.'},429);
    const data=await readJSON(authenticated.request);
    if(!data||Object.keys(data).length!==1||typeof data.challenge!=='string')return json({error:'Controleer je aanvraag.'},400);
    const result=await issueNativeAuthorization(mapped.DB,{siteId:authenticated.siteId,subjectHash:authenticated.subjectHash,userId:authenticated.userId,challenge:data.challenge});
    return result?json(result,201):json({error:'Deze aanmelding kon niet worden klaargezet.'},409);
   }
   if(u.pathname===GOOGLE_PLAY_RTND_PATH){
    if(!await validateProductionTenant(env))return unavailable();
    return await googlePlay.handleNotification(req,env);
   }
   if(u.pathname==='/api/internal/account-activity'){
    if(!await validateProductionTenant(env))return unavailable();
    authenticated=await authenticateProductionSites(req,env,{allowAccountActivity:true});
    if(!authenticated)return json({error:'Meld je aan bij RIG.'},401);
    return handleAccountActivity(authenticated.request,env,{userId:authenticated.userId,siteId:authenticated.siteId});
   }
   if(u.pathname==='/api/tester-credit-codes/redeem'){
    if(!await validateProductionTenant(env))return unavailable();
    authenticated=await authenticateProductionSites(req,env,{allowTesterCreditCodes:true});
    if(!authenticated)return json({error:'Meld je aan bij RIG.'},401);
    return handleTesterCreditCodeRedeem(authenticated.request,env,{userId:authenticated.userId});
   }
   if(u.pathname==='/api/owner/tester-credit-codes'){
    if(!await validateProductionTenant(env))return unavailable();
    authenticated=await authenticateProductionSites(req,env,{allowFinance:true});
    if(!authenticated)return json({error:'Meld je aan bij RIG.'},401);
    return handleOwnerTesterCreditCodes(authenticated.request,env,{userId:authenticated.userId});
   }
   if(u.pathname==='/api/owner/credit-codes'){
    if(!await validateProductionTenant(env))return unavailable();
    authenticated=await authenticateProductionSites(req,env,{allowFinance:true});
    if(!authenticated)return json({error:'Meld je aan bij RIG.'},401);
    return handleOwnerCreditCodes(authenticated.request,env,{userId:authenticated.userId});
   }
   if(u.pathname==='/api/owner/tester-credits'){
    if(!await validateProductionTenant(env))return unavailable();
    authenticated=await authenticateProductionSites(req,env,{allowFinance:true});
    if(!authenticated)return json({error:'Meld je aan bij RIG.'},401);
    return handleOwnerTesterCredits(authenticated.request,env,{userId:authenticated.userId});
   }
   if(u.pathname==='/api/owner/users'){
    if(!await validateProductionTenant(env))return unavailable();
    authenticated=await authenticateProductionSites(req,env,{allowFinance:true});
    if(!authenticated)return json({error:'Meld je aan bij RIG.'},401);
    return handleOwnerUsers(authenticated.request,env,{userId:authenticated.userId});
   }
   if(u.pathname==='/api/security'||u.pathname.startsWith('/api/security/')){
    if(!await validateProductionTenant(env))return unavailable();
    authenticated=await authenticateProductionSites(req,env,{allowCustomerSecurity:true});
    if(!authenticated)return json({error:'Meld je aan bij RIG.'},401);
    return handleCustomerSecurity(authenticated.request,env,{userId:authenticated.userId});
   }
   if(u.pathname===ACCOUNT_SERVICE_OWNER_PATH){
    if(!await validateProductionTenant(env))return unavailable();
    authenticated=await authenticateProductionSites(req,env,{allowFinance:true});
    if(!authenticated)return json({error:'Meld je aan bij RIG.'},401);
    return handleOwnerAccountServiceRequests(authenticated.request,env,{userId:authenticated.userId});
   }
   if(sitesAccountServicePath(u.pathname+u.search,req.method)){
    if(!await validateProductionTenant(env))return unavailable();
    authenticated=await authenticateProductionSites(req,env,{allowAccountService:true});
    if(!authenticated)return json({error:'Meld je aan bij RIG.'},401);
    return handleAccountServiceRequest(authenticated.request,env,{userId:authenticated.userId});
   }
   if(u.pathname.startsWith('/api/owner/accounting')||u.pathname.startsWith('/api/owner/recovery')||u.pathname==='/api/owner/support'||u.pathname.startsWith('/api/owner/invoices')){
    if(!await validateProductionTenant(env))return unavailable();
    authenticated=await authenticateProductionSites(req,env,{allowFinance:true});
    if(!authenticated)return json({error:'Meld je aan bij RIG.'},401);
    const options={userId:authenticated.userId,network};
    if(u.pathname==='/api/owner/accounting/google-play'||u.pathname==='/api/owner/accounting/export/google-play.csv')return await handleGooglePlayAccounting(authenticated.request,env,options);
    if(u.pathname==='/api/owner/support')return ownerSupportCases(env,options);
    if(u.pathname.startsWith('/api/owner/invoices'))return handleInvoiceRoute(authenticated.request,env,options);
    return u.pathname.startsWith('/api/owner/accounting')?handleOwnerAccounting(authenticated.request,env,options):handleOwnerRecovery(authenticated.request,env,options);
   }
   // Financial reporting stays available while generation is paused, and the
   // signed identity is checked again against the exact pinned owner inside.
   if(u.pathname.startsWith('/api/owner/security')){
    if(!await validateProductionTenant(env))return unavailable();
    authenticated=await authenticateProductionSites(req,env,{allowSecurity:true});
    if(!authenticated)return json({error:'Meld je aan bij RIG.'},401);
    return handleOwnerSecurity(authenticated.request,env,{userId:authenticated.userId});
   }
   if(u.pathname.startsWith('/api/owner/finance')){
    if(!await validateProductionTenant(env))return unavailable();
    authenticated=await authenticateProductionSites(req,env,{allowFinance:true});
    if(!authenticated)return json({error:'Meld je aan bij RIG.'},401);
    return handleOwnerFinance(authenticated.request,env,{userId:authenticated.userId,network});
   }
   // Existing purchases must stay recoverable while generation is suspended.
   // These routes still require the live tenant and the signed Sites identity,
   // but never acquire a media lease or a generation capability.
   if(u.pathname==='/api/session'||u.pathname.startsWith('/api/payments/')){
    if(!await validateProductionTenant(env))return unavailable();
    authenticated=await authenticateProductionSites(req,env);
    if(!authenticated)return json({error:'Meld je aan bij RIG.'},401);
    if(u.pathname.startsWith('/api/payments/google-play/'))return await googlePlay.handleUser(authenticated.request,env,{userId:authenticated.userId});
    if(u.pathname==='/api/payments/billing')return handlePurchaseBilling(authenticated.request,env,{userId:authenticated.userId});
    if(/^\/api\/payments\/orders\/[A-Za-z0-9_-]{12,80}\/invoice$/.test(u.pathname))return handleInvoiceRoute(authenticated.request,env,{userId:authenticated.userId});
    if(u.pathname.startsWith('/api/payments/support-requests'))return handleCustomerSupport(authenticated.request,env,{userId:authenticated.userId});
    const receipt=/^\/api\/payments\/orders\/([A-Za-z0-9_-]{12,80})\/receipt$/.exec(u.pathname);
    if(receipt)return handleOwnedPaymentReceipt(authenticated.request,env,{userId:authenticated.userId,requestId:receipt[1]});
    return payments.user(authenticated.request,env,authenticated.userId);
   }
   const context=await createProductionGenerationContext(env);
   if(!context){
    if(u.pathname!=='/api/video-config'||req.method!=='GET'||!await validateProductionTenant(env))return unavailable();
    authenticated=await authenticateProductionSites(req,env,{allowGeneration:true});
    if(!authenticated)return json({error:'Meld je aan bij RIG.'},401);
    return json({enabled:false,funding:'credits',currency:'EUR',mode:'live'});
   }
   const mapped={...context.env,RIG_SITES_BRIDGE_ORIGIN:env.RIG_PRODUCTION_BRIDGE_ORIGIN};
   if(u.pathname.startsWith('/provider-inputs/'))return handleProviderInput(req,mapped,{productionContext:context,verifyTenant:async()=>Boolean(await createProductionGenerationContext(env))});
   const leaseFactory=db=>createDurableMediaLease(db,{mode:'live',productionContext:context});
   authenticated=await authenticateProductionSites(req,env,{allowGeneration:true,leaseFactory,productionContext:context});
   if(authenticated?.deniedResponse)return authenticated.deniedResponse;
   if(!authenticated)return json({error:'Meld je aan bij RIG.'},401);
   const {userId}=authenticated;
   if(isChatgptJobStatus(u.pathname+u.search,req.method)){
    if(!await d1Limit({env:mapped,category:'generation',userId,method:'GET'}))return json({error:'Te veel aanvragen.'},429);
    return json(await readChatgptJobStatus(mapped.DB,userId,u.pathname));
   }
   if(u.pathname.startsWith('/api/sponsor-invitations/'))return handleProductionInvitation(authenticated.request,env,{userId,productionContext:context});
   const approvals=createChatgptApprovals(mapped.DB,{mode:'live',productionContext:context});
   const issue=u.pathname==='/api/chatgpt/quote-approvals',consume=u.pathname==='/api/chatgpt/quote-approvals/consume';
   if(issue||consume){
    if(req.method!=='POST'||u.search)return json({error:'Aanvraag geweigerd.'},400);
    if(await d1Limit({env:mapped,category:'generation',userId,method:'POST'})!==true)return json({error:'Te veel aanvragen.'},429);
    const data=await readJSON(authenticated.request),keys=issue?['quoteId']:['quoteId','approvalToken'];
    if(!data||Object.keys(data).length!==keys.length||keys.some(k=>typeof data[k]!=='string'))return json({error:'Controleer je aanvraag.'},400);
    const result=issue?await approvals.issue(userId,data):await approvals.consume(userId,data);
    return result?json(result,issue?201:200):json({error:'Deze prijsbevestiging is niet beschikbaar of verlopen.'},409);
   }
   if(u.pathname==='/api/generations'&&req.method==='POST'){
    const data=await readJSON(authenticated.request),required=['quoteId','idempotencyKey','approvalToken'];
    if(!data||required.some(k=>typeof data[k]!=='string')||Object.keys(data).some(k=>!required.includes(k)&&k!=='transferConsent'&&k!=='verification')||Object.hasOwn(data,'transferConsent')&&data.transferConsent!=='fal-temporary-links-v1')return json({error:'Bevestig eerst de prijs.'},403);
    const approval=await approvals.consume(userId,data);if(!approval||approval.idempotencyKey!==data.idempotencyKey)return json({error:'Bevestig eerst de prijs.'},403);
    authenticated.request=new Request(authenticated.request.url,{method:'POST',headers:authenticated.request.headers,body:JSON.stringify({quoteId:data.quoteId,idempotencyKey:data.idempotencyKey,...(data.transferConsent?{transferConsent:data.transferConsent}:{}),...(Object.hasOwn(data,'verification')?{verification:data.verification}:{})})});
   }
   const handler=await videoFactory(env,{trustedUserId:userId,productionContext:context,lease:authenticated.lease??leaseFactory(mapped.DB),preparationReservation:authenticated.preparationReservation,providerFetch:network,gatewayFetch:network});
   return await handler(authenticated.request);
  }catch{return unavailable()}
  finally{try{await authenticated?.releaseUnused?.()}catch{}}
 }
 return {fetch:dispatch};
}
