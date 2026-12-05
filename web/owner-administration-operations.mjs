// Explicit, operation-bound payloads for future owner administration features.
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const HASH=/^[a-f0-9]{64}$/;
export const administrationFields=Object.freeze({
 'accounting-document':['idempotencyKey','orderId','externalInvoiceReference','documentDate','recordType','deliveryStatus','note','replacesDocumentId'],
 'recovery-note':['idempotencyKey','kind','caseId','expectedVersion','status','note'],
 'recovery-payment':['orderId','idempotencyKey','expectedVersion','providerPaymentId'],
 'tester-credit':['idempotencyKey','userId','amountCents','campaign'],
 'tester-code-issue':['idempotencyKey','codeId','codeHash','amountCents','campaign'],
 'owner-credit-code':['idempotencyKey','codeId','codeHash','amountCents','maxPerUser','audience','label']
});
const date=value=>typeof value==='string'&&/^20\d{2}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$/.test(value)&&new Date(value+'T00:00:00Z').toISOString().slice(0,10)===value;
const text=(value,min,max)=>typeof value==='string'&&Array.from(value.trim()).length>=min&&Array.from(value).length<=max&&!/[\u0000-\u001f\u007f]/.test(value);
export function validateAdministrationPayload(operation,payload){
 const fields=administrationFields[operation];if(!fields)throw Error('Unknown owner operation');
 const required=fields.filter(x=>x!=='replacesDocumentId');
 if(required.some(k=>!Object.hasOwn(payload,k))||Object.keys(payload).some(k=>!fields.includes(k))||!UUID.test(payload.idempotencyKey||''))throw Error('Invalid administration request');
 if(operation==='accounting-document'){
  if(!UUID.test(payload.orderId||'')||!text(payload.externalInvoiceReference,1,80)||!date(payload.documentDate)||!['invoice','accounting-entry'].includes(payload.recordType)||!['prepared','recorded-in-accountable','peppol-sent-manually'].includes(payload.deliveryStatus)||(payload.deliveryStatus==='peppol-sent-manually'&&payload.recordType!=='invoice')||!text(payload.note,0,240)||Object.hasOwn(payload,'replacesDocumentId')&&!UUID.test(payload.replacesDocumentId))throw Error('Invalid document');
 }else if(operation==='recovery-note'){
  if(!['payment','generation'].includes(payload.kind)||!UUID.test(payload.caseId||'')||!HASH.test(payload.expectedVersion||'')||!['investigating','waiting-provider','reviewed'].includes(payload.status)||!text(payload.note,1,1000))throw Error('Invalid case note');
 }else if(operation==='tester-code-issue'){
  if(!UUID.test(payload.codeId||'')||!HASH.test(payload.codeHash||'')||payload.amountCents!==500||payload.campaign!=='play-closed-20261125')throw Error('Invalid tester code');
 }else if(operation==='owner-credit-code'){
  if(!UUID.test(payload.codeId||'')||!HASH.test(payload.codeHash||'')||!ownerCodeAmount(payload.amountCents)||!Number.isSafeInteger(payload.maxPerUser)||payload.maxPerUser<1||payload.maxPerUser>20||!['tester','customer'].includes(payload.audience)||!text(payload.label,0,60)||payload.label!==payload.label.trim())throw Error('Invalid credit code');
 }else if(operation==='tester-credit'){
  if(!/^u-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(payload.userId||'')||payload.amountCents!==500||payload.campaign!=='play-closed-20261125')throw Error('Invalid tester credit');
 }else if(!UUID.test(payload.orderId||'')||!HASH.test(payload.expectedVersion||'')||!/^tr_[A-Za-z0-9]{6,80}$/.test(payload.providerPaymentId||''))throw Error('Invalid payment proof');
}
export const ownerCodeAmount=value=>Number.isSafeInteger(value)&&value>=100&&value<=5000&&value%100===0;
export function administrationSummary(operation,payload){
 if(operation==='owner-credit-code')return `Een eenmalige tegoedcode van €${payload.amountCents/100} maken voor een ${payload.audience==='tester'?'tester':'klant'}${payload.label?` (${payload.label})`:''}. Eén account kan in totaal maximaal ${payload.maxPerUser} ${payload.maxPerUser===1?'tegoedcode':'tegoedcodes'} inwisselen, deze inbegrepen. Videogeneraties met dit tegoed gebruiken jouw echte Fal-tegoed na prijsbevestiging. Codereferentie ${payload.codeId}.`;
 if(operation==='tester-code-issue')return `Een testcode van €5 reserveren of vervangen voor deze testgroep. Maximaal twaalf codes, samen met eerder testtegoed maximaal €65. Alleen een nog niet ingewisselde code kan worden vervangen; de vorige code vervalt dan. Geen dagelijkse aanvulling. Een tester kiest zelf een video en bevestigt vooraf de prijs. Codereferentie ${payload.codeId}.`;
 if(operation==='tester-credit')return `Eenmalig €5 gratis RIG-testtegoed geven aan account ${payload.userId}. Maximaal dertien accounts (Ad en twaalf testers) en €65 totaal in deze testgroep. Geen dagelijkse aanvulling. Videogeneraties gebruiken jouw echte Fal-tegoed na prijsbevestiging door de tester.`;
 if(operation==='accounting-document')return `Administratiereferentie vastleggen voor bestelling ${payload.orderId}: ${payload.externalInvoiceReference}, ${payload.documentDate}, ${payload.recordType}, ${payload.deliveryStatus}. Dit is een door jou ingevoerde status, geen bevestiging door Accountable of Peppol.`;
 if(operation==='recovery-note')return `Onderzoeksnotitie bewaren voor ${payload.kind==='payment'?'betaling':'video'} ${payload.caseId}: ${payload.status}; ${payload.note}. Dit verandert geen tegoed en start geen betaling of video.`;
 if(operation==='recovery-payment')return `Mollie-betaling ${payload.providerPaymentId} controleren en koppelen aan bestelling ${payload.orderId}. Alleen bij overeenkomend profiel, bedrag en bestelgegevens wordt de bestaande betaling verwerkt. Er wordt geen nieuwe betaling aangemaakt.`;
 return null;
}
