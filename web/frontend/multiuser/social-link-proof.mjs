import {startAuthentication} from '@simplewebauthn/browser';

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
