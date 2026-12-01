import {startAuthentication,startRegistration} from '@simplewebauthn/browser';

const form=document.getElementById('rigLinkProof');
if(form)form.addEventListener('submit',async event=>{
 event.preventDefault();
 const button=form.querySelector('button');
 if(button.disabled)return;
 button.disabled=true;
 const language=document.documentElement.lang;
 const messages={
  nl:['Bevestig met het apparaat dat je eerder bij RIG hebt ingesteld.','De bevestiging is niet gelukt. Probeer opnieuw.'],
  en:['Use the passkey you previously registered with RIG.','Device confirmation failed. Try again.'],
  fr:['Utilisez la clé d’accès déjà enregistrée dans RIG.','La confirmation a échoué. Réessayez.']
 };
 const copy=messages[language]??messages.nl;
 let note=form.querySelector('[role="status"]');
 if(!note){note=document.createElement('p');note.setAttribute('role','status');form.append(note);}
 try{
  const options=await fetch('/auth/link-options',{method:'POST',credentials:'same-origin',redirect:'error'});
  if(!options.ok){note.textContent=options.status===403?copy[0]:copy[1];return;}
  const {publicKey}=await options.json();
  const credential=await startAuthentication({optionsJSON:publicKey});
  form.elements.verification.value=JSON.stringify(credential);
  HTMLFormElement.prototype.submit.call(form);
 }catch{note.textContent=copy[1];}finally{button.disabled=false;}
});


const device=document.getElementById('rigFirstDevice');
if(device)device.addEventListener('click',async()=>{
 if(device.disabled)return;
 device.disabled=true;
 const note=document.getElementById('rigDeviceStatus');
 note.textContent='';
 let locked=false;
 async function register(step,body){
  const response=await fetch('/api/security/registration/'+step,{method:'POST',credentials:'same-origin',redirect:'error',
   headers:{'content-type':'application/json','x-rig-expected-user':device.dataset.user},body:JSON.stringify(body)});
  const data=await response.json();
  if(!response.ok){locked=data.code==='credential_management_locked';throw Error('Registration unavailable');}
  return data;
 }
 try{
  const options=await register('options',{label:device.dataset.label});
  if(options.publicKey?.rp?.id!==location.hostname || options.publicKey?.authenticatorSelection?.userVerification!=='required' ||
     typeof options.challengeId!=='string' || !Number.isSafeInteger(options.expiresAt) || options.expiresAt<=Date.now())throw Error('Invalid registration options');
  const credential=await startRegistration({optionsJSON:options.publicKey});
  const result=await register('verify',{challengeId:options.challengeId,credential});
  if(result.configured!==true || result.status!=='active')throw Error('Registration not confirmed');
  location.replace('/auth/methods');
 }catch{
  note.textContent=locked?device.dataset.locked:device.dataset.failed;
  device.disabled=locked;
 }
});
