import {socialLoginCopy} from '../../social-login-ui.mjs';
import {protectPrivateHistory} from './history-privacy.mjs';
import {createNativeSiteAuth} from './native-site-auth.mjs';
import {prepareGuardedBinding} from './guarded-binding.mjs';
import {enableVideoIfAvailable} from './video-capability.mjs';
import {captureSponsorInvitation,mountSponsorInvitation} from './invitation.mjs';
import {isMollieCheckoutURL} from '../../mollie-checkout-url.mjs';
import {mountStartPhoto} from './start-photo.mjs';

function mountAccountDialog({browser,el,logout,binding}) {
 const trigger=el('accountButton'),dialog=el('accountDialog');
 if(!trigger||typeof dialog?.showModal!=='function')return ()=>{};
 const overview=el('accountOverview'),privacy=el('accountPrivacyPage'),privacyButton=el('accountPrivacy');
 const close=el('accountClose'),back=el('accountBack'),credits=el('accountCredits'),headerCredits=el('creditsButton');
 const referenceRow=el('accountReferenceRow'),reference=el('accountReference');
 const accountReference=/^u-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(binding?.userId||'')?'RIG-'+binding.userId.slice(2).toUpperCase():null;
 function clearReference(){if(reference)reference.textContent='';if(referenceRow)referenceRow.hidden=true;}
 function showPrivacy(open){
  overview.hidden=open;privacy.hidden=!open;
  dialog.setAttribute('aria-labelledby',open?'accountPrivacyTitle':'accountTitle');
  (open?back:privacyButton).focus();
 }
 function open(){
  if(!binding?.isActive()){clearReference();return;}
  if(reference&&referenceRow){reference.textContent=accountReference||'';referenceRow.hidden=!accountReference;}
  credits.textContent=browser.rigVideoFunding==='owner-provider'?'Eigen Fal-account':headerCredits.textContent;
  dialog.showModal();
  close.focus();
 }
 function reset(){showPrivacy(false);trigger.focus();}
 function closeDialog(){dialog.close();}
 function viewCredits(){closeDialog();headerCredits.click();}
 function viewPrivacy(){showPrivacy(true);}
 function goBack(){showPrivacy(false);}
 function cancel(event){if(!privacy.hidden){event.preventDefault();goBack();}}
 const listeners=[[trigger,'click',open],[close,'click',closeDialog],[privacyButton,'click',viewPrivacy],
  [back,'click',goBack],[credits,'click',viewCredits],[dialog,'cancel',cancel],[dialog,'close',reset]];
 const logoutLocation=logout.parentNode;
 el('accountSignout').append(logout);
 for(const [target,type,listener]of listeners)target.addEventListener(type,listener);
 trigger.hidden=false;
 return ()=>{
  for(const [target,type,listener]of listeners)target.removeEventListener(type,listener);
  if(dialog.open)closeDialog();
  trigger.hidden=true;clearReference();
  logoutLocation.append(logout);
 };
}

// A RIG video prepared in Claude opens Studio with #rig-claude-quote=<id>.
// Sign-in can return to "/" without the fragment, so this tab keeps the id
// briefly; generation-ui.js takes it once and the server checks the account.
function captureClaudeQuote(browser){
 try{
  const match=/^#rig-claude-quote=([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/.exec(browser.location.hash);
  if(match)browser.sessionStorage.setItem('rig-claude-quote',JSON.stringify({id:match[1],at:Date.now()}));
 }catch{}
}

// Bundle this export as the Site's browser entry and call it once. It shares
// the existing studio, media editor and account-scoped recovery state.
export async function startNativeSiteApp({window:browser,document=browser?.document,auth,loadScript}={}){
 const invitation=captureSponsorInvitation({browser});
 captureClaudeQuote(browser);
 const el=id=>document.getElementById(id),status=el('authStatus'),inlineStatus=el('authInlineStatus'),gate=el('authGate'),studio=el('rigStudio');
 // This marker is emitted only by the separate server-built /android/ entry.
 // It selects the store UI, never an identity, entitlement or price authority.
 const androidPath=new URL(browser.location.href).pathname==='/android/';
 const googlePlay=document.querySelector('meta[name="rig-app-channel"]')?.getAttribute('content')==='google-play'&&androidPath;
 if(androidPath&&!googlePlay){status.textContent='De Android-versie is momenteel niet beschikbaar.';studio.hidden=true;gate.hidden=false;return {dispose(){}};}
 function anchor(id,href,text){const current=el(id);if(!current)throw Error('RIG-pagina ontbreekt.');let link=current;if(current.tagName!=='A'){link=document.createElement('a');link.id=id;link.className=current.className;link.hidden=current.hidden;current.replaceWith(link);}link.href=href;link.target='_top';link.textContent=text;return link;}
 const direct=el('rigDirectLogin'),copy=socialLoginCopy(direct?.lang);
 function showSignIn(show){login.hidden=!show;if(direct)direct.hidden=!show;}
 const returnPath=googlePlay?'/android/':'/';
 const confirmLogout=Boolean(direct || el('rigPilotSignout'));
 const logoutRoute=confirmLogout?'/auth/signout':'/signout-with-chatgpt';
 const login=anchor('authLogin','/signin-with-chatgpt?return_to='+encodeURIComponent(returnPath),copy.hosted);
 const logout=anchor('authLogout',logoutRoute+(googlePlay?'?return_to=%2Fandroid%2F':''),copy.signOut);
 auth??=createNativeSiteAuth({browser,fetchImpl:browser.fetch.bind(browser)});
 loadScript??=(name=>new Promise((resolve,reject)=>{const script=document.createElement('script');script.src=`/multiuser/${name}`;script.onload=resolve;script.onerror=reject;document.body.appendChild(script);}));
 let binding=null,unsubscribe=()=>{},disposeAccount=()=>{},disposeStartPhoto=()=>{},invitationUi=null,ended=false;
 protectPrivateHistory(browser,()=>binding?.dispose());
 browser.rigNativeSite=true;browser.rigVideoEnabled=false;browser.rigPaymentChannel=googlePlay?'google-play':'mollie';
 function endSession(reason){if(ended)return;ended=true;disposeAccount();disposeStartPhoto();browser.rigGenerationDispose?.();browser.rigFlowDispose?.();browser.rigOwnerVerification?.dispose();browser.rigCustomerVerification?.dispose();browser.rigFinanceDispose?.();browser.rigOwnerAdministration?.dispose();browser.rigPaymentsDispose?.();invitationUi?.dispose();binding?.dispose();unsubscribe();auth.dispose?.();studio.hidden=true;gate.hidden=false;showSignIn(true);logout.hidden=true;
  if(reason==='session_conflict'){
   status.textContent=copy.conflict;
   login.href='/auth/signout'+(googlePlay?'?return_to=%2Fandroid%2F':'');login.textContent=copy.signOut;
   if(direct)direct.hidden=true;
   for(const link of gate.querySelectorAll('.rig-connect-link'))link.hidden=true;
  }else status.textContent=copy.changed;
 }
 // Direct sign-out asks for confirmation before ending the session.
 if(!confirmLogout)logout.addEventListener('click',()=>{binding?.dispose({logout:true});endSession();});
 const enable=async()=>{const ready=await enableVideoIfAvailable({binding,window:browser,document,loadScript});if(binding?.isActive())el('videoAvailabilityNote').textContent=browser.rigVideoAvailabilityMessage??(browser.rigVideoUnavailableReason==='owner_test_limit'?'Je eenmalige eigenaarstest is gebruikt. Je bestaande video-opdracht blijft bereikbaar.':browser.rigVideoFunding==='owner-provider'?'Je gebruikt je eigen fal-account. Je ziet de Fal-raming vóór je bevestigt.':browser.rigVideoFunding==='credits'?'Je ziet de prijs vóór je bevestigt. Je betaalt met je RIG-tegoed.':browser.rigVideoFunding==='sponsored'?'Je video’s worden betaald uit je gratis testtegoed. Je ziet de prijs vóór je bevestigt.':!ready?'Activeer je uitnodiging om een video te maken.':browser.rigVideoFunding==='owner'?'Je ziet de prijs vóór je bevestigt. Een bevestigde video gebruikt echt fal-tegoed.':'Je ziet de prijs vóór je een video maakt.');return ready;};
 try{
  // The guard's first server read determines both sign-in and the account
  // to watch. It verifies again after subscribing and before showing Studio.
  const guarded=await prepareGuardedBinding({auth,browser,onChanged:endSession});binding=guarded.binding;unsubscribe=guarded.stop;
  if(ended){binding.dispose();unsubscribe();return {dispose:endSession};}
  browser.rigScopedStorage=binding.scopedStorage;browser.rigDraftStorage=binding.draftStorage;
  browser.rigRequest=googlePlay?(path,options={})=>{
   const googleStatus=typeof path==='string'&&/^\/api\/payments\/google-play\/status(?:\?intentId=[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})?$/.test(path);
   if(typeof path==='string'&&path.startsWith('/api/payments/')&&!googleStatus&&!['/api/payments/balance','/api/payments/google-play/config','/api/payments/google-play/intents','/api/payments/google-play/confirm'].includes(path))throw Error('Tegoed kopen gaat hier via Google Play.');
   return binding.request(path,options);
  }:binding.request;
  browser.rigOpenVideo=binding.openVideo;browser.rigSessionActive=binding.isActive;
  // Recheck the bound account immediately before leaving for Mollie. A late
  // checkout response from an ended session must never navigate this tab.
  browser.rigCheckout=async value=>{
   if(googlePlay)throw Error('Tegoed kopen gaat hier via Google Play.');
   if(!isMollieCheckoutURL(value))throw Error('Ongeldige betaalpagina.');
   if(!binding.isActive()||await auth.sessionSubject()!==binding.userId){endSession();throw Error('Je aanmelding is gewijzigd. Meld je opnieuw aan.');}
   if(!binding.isActive())throw Error('Je aanmelding is gewijzigd. Meld je opnieuw aan.');
   browser.location.assign(new URL(value).href);
  };
  logout.hidden=false;showSignIn(false);gate.hidden=true;studio.hidden=false;status.textContent=copy.signedIn;
  for(const name of ['media.js','app.js','flow.js']){await loadScript(name);if(!binding.isActive())throw Error('Aanmelding gewijzigd.');}
  disposeStartPhoto=mountStartPhoto({browser,document,binding,selection:browser.rigStartPhotoSelection});
  await loadScript('owner-security.js');if(!binding.isActive())throw Error('Aanmelding gewijzigd.');
  await loadScript('customer-security.js');if(!binding.isActive())throw Error('Aanmelding gewijzigd.');
  await enable();if(!binding.isActive())throw Error('Aanmelding gewijzigd.');
  await loadScript(googlePlay?'google-play-payments.js':'payments.js');if(!binding.isActive())throw Error('Aanmelding gewijzigd.');
  disposeAccount=mountAccountDialog({browser,el,logout,binding});
  // Finance is an optional owner view. Its availability never blocks the studio.
  try{await loadScript('owner-administration.js');await loadScript('finance.js');}catch{}
  if(!binding.isActive())throw Error('Aanmelding gewijzigd.');
  invitationUi=mountSponsorInvitation({invitation,binding,document,onRedeemed:enable});
  return {binding,dispose:endSession};
 }catch(error){
  if(error?.code==='session_conflict')endSession(error.code);
  else if(!ended&&!binding&&error?.code==='missing_session'){status.textContent=copy.signedOut;showSignIn(true);}
  else if(!ended)(studio.hidden?status:inlineStatus).textContent=copy.failed;
  return {dispose:endSession};
 }
}
if(typeof window!=='undefined'&&window.document)void startNativeSiteApp({window});
