'use strict';
(() => {
 window.rigOwnerAdministration?.dispose?.();
 if(window.rigNativeSite!==true||typeof window.rigRequest!=='function'||typeof window.rigSessionActive!=='function')return;
 const binding={request:window.rigRequest,active:window.rigSessionActive},UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/,HASH=/^[a-f0-9]{64}$/;
 const INVOICE_NUMBER=/^RIG-20\d{2}-\d{6,12}$/;
 const issueReasons={payment_not_verified:'Betaalbewijs controleren',credit_not_verified:'Tegoedbijschrijving controleren',payment_reversed:'Terugboeking controleren',external_document_exists:'Bestaande externe registratie controleren',acceptance_missing:'Aankoopbevestiging ontbreekt',acceptance_invalid:'Aankoopbevestiging controleren',seller_invalid:'Verkopersgegevens controleren',billing_missing:'Factuuradres ontbreekt',billing_invalid:'Factuurgegevens controleren',invoice_snapshot_invalid:'Bewaarde factuur controleren',number_collision:'Factuurnummer is al in gebruik',numbering_exhausted:'Factuurnummering controleren',source_changed:'Aankoopgegevens zijn gewijzigd',invoice_storage_unavailable:'Factuuropslag niet beschikbaar',production_unavailable:'Factuuromgeving controleren'};
 const invoiceMail={'not-sent':'Nog niet per e-mail overgedragen',sending:'Verzending wordt gecontroleerd',sent:'Mail door verzenddienst aanvaard; controle in Accountable blijft nodig',unknown:'Verzenduitkomst onbekend; eerst onderzoeken',failed:'Verzending niet bevestigd; handmatig controleren'};
 const exports=new Map([['purchases','Aankopen via Mollie'],['google-play','Google Play'],['credit-events','Tegoedverloop'],['costs','Vastgelegde kosten'],['estimates','Kostenramingen']]);
 const recordTypes={'invoice':'Factuur','accounting-entry':'Boekingsreferentie'},delivery={'prepared':'Referentie klaargezet','recorded-in-accountable':'Zelf verwerkt in Accountable','peppol-sent-manually':'Zelf via Peppol verzonden'};
 const caseStatuses={'investigating':'In onderzoek','waiting-provider':'Wacht op aanbieder','reviewed':'Onderzocht, uitkomst apart beoordelen'};
 const states={creating:'Wordt aangemaakt',open:'Nog niet betaald',paid:'Betaald',expired:'Verlopen',failed:'Mislukt',unknown:'Onbekende uitkomst',credit_pending_review:'Tegoed in onderzoek',reversal_review:'Terugboeking in onderzoek',submitting:'Wordt verstuurd',queued:'In verwerking'};
 let disposed=false,root=null,onChanged=()=>{},accounting=null,recovery=null,users=null,services=null,codes=null,creditCodes=null;
 const urls=new Set(),timers=new Set();
 const current=()=>!disposed&&window.rigRequest===binding.request&&window.rigSessionActive===binding.active&&binding.active()===true;
 const el=(tag,text,cls)=>{const node=document.createElement(tag);if(text!==undefined)node.textContent=String(text);if(cls)node.className=cls;return node;};
 const euro=value=>Number.isSafeInteger(value)?new Intl.NumberFormat('nl-BE',{style:'currency',currency:'EUR'}).format(value/100):'Nog onbekend';
 const date=value=>{const d=new Date(typeof value==='string'&&/^\d{4}-\d{2}-\d{2} /.test(value)?value.replace(' ','T')+'Z':value);return Number.isNaN(d.getTime())?'—':new Intl.DateTimeFormat('nl-BE',{timeZone:'Europe/Brussels',day:'2-digit',month:'2-digit',year:'numeric'}).format(d);};
 const today=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Brussels',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
 function onPageHide(event){if(event.persisted!==true||!current())dispose();}
 function dispose(){
  if(disposed)return;disposed=true;
  for(const state of [accounting,recovery,users,services,codes,creditCodes])if(state){state.loadId++;state.actionId++;}
  if(accounting?.verifying||recovery?.verifying||users?.verifying||codes?.verifying||creditCodes?.verifying)window.rigOwnerVerification?.cancel?.();
  if(codes){codes.pending=null;codes.shown=null;}
  if(creditCodes){creditCodes.pending=null;creditCodes.shown=null;}
  if(users?.credits)users.credits.loadId++;
  for(const url of urls)URL.revokeObjectURL(url);urls.clear();for(const timer of timers)clearTimeout(timer);timers.clear();
  root?.replaceChildren();root=null;accounting=null;recovery=null;users=null;services=null;codes=null;creditCodes=null;
  window.removeEventListener('pagehide',onPageHide);document.getElementById('authLogout')?.removeEventListener('click',dispose);
 }
 function check(){if(!current()){dispose();throw Error('Je aanmelding is gewijzigd.');}}
 function message(state,text,error=false){if(!current()||!state)return;state.status.textContent=text;state.status.dataset.error=String(error);}
 async function response(path,options={}){
  check();const result=await binding.request(path,{cache:'no-store',...options});check();
  if(result.status===401||result.status===403){dispose();throw Error('Administratie is alleen beschikbaar voor de eigenaar.');}
  return result;
 }
 async function request(path,options={}){
  const result=await response(path,options);let data;try{data=await result.json();}catch{throw Error('Het antwoord kon niet worden gelezen. Probeer opnieuw.');}check();
  if(!result.ok){const error=Error(typeof data?.error==='string'?data.error.slice(0,400):'De aanvraag is niet gelukt.');error.status=result.status;error.code=data?.code;throw error;}return data;
 }
 function field(parent,label,id,type='text',choices){
  const wrap=el('label',undefined,'finance-field'),input=el(type==='select'?'select':type==='textarea'?'textarea':'input');input.id=id;if(type!=='select'&&type!=='textarea')input.type=type;wrap.append(el('span',label),input);parent.append(wrap);
  if(choices)for(const [value,text]of Object.entries(choices)){const option=el('option',text);option.value=value;input.append(option);}return input;
 }
 function table(parent,labels,rows,empty){
  if(!rows.length){parent.append(el('p',empty,'finance-empty'));return;}
  const wrap=el('div',undefined,'finance-table-wrap'),node=el('table',undefined,'finance-table'),thead=el('thead'),head=el('tr'),body=el('tbody');
  for(const text of labels)head.append(el('th',text));thead.append(head);node.append(thead,body);for(const row of rows){const tr=el('tr');for(const item of row){const cell=el('td');if(item instanceof Node)cell.append(item);else cell.textContent=String(item??'—');tr.append(cell);}body.append(tr);}wrap.append(node);parent.append(wrap);
 }
 function panel(parent,title){
  const details=el('details',undefined,'finance-details'),status=el('p','Open dit onderdeel om de gegevens op te halen.','finance-status'),output=el('section',undefined,'finance-section'),bar=el('div',undefined,'finance-toolbar'),refresh=el('button','Vernieuwen');refresh.type='button';status.setAttribute('role','status');status.setAttribute('aria-live','polite');
  details.append(el('summary',title),bar,status,output);bar.append(refresh);parent.append(details);
  return {details,status,output,bar,refresh,loaded:false,loading:false,loadId:0,actionId:0,verifying:false};
 }
 function formLock(form){const prior=[...form.querySelectorAll('input,select,textarea,button')].map(node=>[node,node.disabled]);for(const [node]of prior)node.disabled=true;return()=>{if(current()&&form.isConnected)for(const [node,value]of prior)node.disabled=value;};}
 async function protectedPost(state,form,operation,payload,path,snapshot,body=payload){
  check();if(typeof window.rigOwnerVerification?.prepare!=='function')throw Error('De apparaatbevestiging is niet beschikbaar. Vernieuw RIG.');
  if(state.mutating)throw Error('Er wordt al een beheerwijziging verwerkt.');
  const action=++state.actionId,load=state.loadId,initial=snapshot();state.verifying=true;state.mutating=true;
  try{
   let verification;try{verification=await window.rigOwnerVerification.prepare(operation,payload);}finally{state.verifying=false;}
   check();if(action!==state.actionId||load!==state.loadId||!form.isConnected||snapshot()!==initial)throw Error('De gegevens zijn gewijzigd. Controleer en bevestig opnieuw.');
   if(!verification)throw Error('De apparaatbevestiging is niet afgerond. Er is niets bewaard.');
   return await request(path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({...body,verification})});
  }finally{state.mutating=false;}
 }
 function watchForm(state,form){const changed=()=>{if(state.verifying){state.actionId++;window.rigOwnerVerification?.cancel?.();}};form.addEventListener('input',changed);form.addEventListener('change',changed);}
 async function download(kind){
  if(!exports.has(kind))throw Error('Deze export is niet beschikbaar.');const state=accounting,month=state.month.value,query=month?'?month='+month:'';
  if(query&&!/^\?month=20\d{2}-(?:0[1-9]|1[0-2])$/.test(query))throw Error('Kies een geldige maand.');
  message(state,'Export ophalen…');const result=await response('/api/owner/accounting/export/'+kind+'.csv'+query);
  if(!result.ok){let data;try{data=await result.json();}catch{}throw Error(data?.error||'De export kon niet worden opgehaald.');}
  if(!(result.headers.get('content-type')||'').toLowerCase().startsWith('text/csv'))throw Error('Het antwoord is geen administratie-export.');
  const blob=await result.blob();check();if(blob.size>8*1024*1024)throw Error('Deze export is te groot. Kies een afzonderlijke maand.');
  const url=URL.createObjectURL(blob);urls.add(url);const anchor=el('a');anchor.href=url;anchor.download='RIG-'+kind+'-'+(month||'alle-periodes')+'.csv';document.body.append(anchor);anchor.click();anchor.remove();
  const timer=setTimeout(()=>{timers.delete(timer);URL.revokeObjectURL(url);urls.delete(url);},1000);timers.add(timer);message(state,'Export gedownload. Dit is een handmatige overdracht, geen automatische Accountable-import.');
 }
 async function loadAccounting(){
  const state=accounting;if(!current()||!state)return;const token=++state.loadId;state.actionId++;state.loading=true;state.refresh.disabled=true;message(state,'Administratie ophalen…');
  try{
   const month=state.month.value;if(month&&!/^20\d{2}-(?:0[1-9]|1[0-2])$/.test(month))throw Error('Kies een geldige maand.');
   const data=await request('/api/owner/accounting'+(month?'?month='+month:''));if(token!==state.loadId)return;
   if(data?.provider!=='accountable'||data.connection!=='manual'||data.formalAccountingComplete!==false||!Array.isArray(data.purchases)||!Array.isArray(data.documents)||!Array.isArray(data.checklist))throw Error('Het administratieoverzicht is niet beschikbaar.');
   state.data=data;state.loaded=true;renderAccounting(state,data);if(typeof data.automaticInvoiceIssuance==='boolean')await loadInvoices(state,token,month);if(token!==state.loadId)return;message(state,'Bijgewerkt. Accountable-verwerking blijft apart te controleren; Referenties zijn handmatig door jou geregistreerd.');
  }catch(error){if(token===state.loadId)message(state,error.message,true);}finally{if(current()&&token===state.loadId){state.loading=false;state.refresh.disabled=false;}}
 }
 function renderAccounting(state,data){
  state.output.replaceChildren();state.invoiceOutput=null;state.output.append(el('p',data.automaticInvoiceIssuance===true?'RIG geeft de originele factuur uit voor bevestigde aankopen. Importeer deze als externe factuur in Accountable; maak geen tweede verkoopfactuur. Accountable controleert en boekt de invoer afzonderlijk.':'Accountable is je facturatie- en boekhoudapp. RIG is niet automatisch verbonden en verstuurt geen Peppol-facturen. Maak de juiste registratie in Accountable en bewaar hier de referentie.','finance-policy-note'));
  if(typeof data.automaticInvoiceIssuance==='boolean'){
   const section=el('section',undefined,'finance-section');section.append(el('h3','Originele RIG-facturen'),el('p',data.accountableDeliveryConfigured===true?'Factuurmail is ingesteld. Een verzendbevestiging bewijst geen ontvangst, validatie of boeking in Accountable.':'Factuurmail is nog niet ingesteld. Download de PDF’s of maand-ZIP en importeer de originele bestanden zelf in Accountable.','finance-policy-note'));
   const zip=el('button','Facturen van deze maand · ZIP');zip.type='button';zip.dataset.invoiceZip='true';zip.disabled=!/^20\d{2}-(?:0[1-9]|1[0-2])$/.test(state.month.value);zip.addEventListener('click',async()=>{const month=state.month.value;if(!/^20\d{2}-(?:0[1-9]|1[0-2])$/.test(month)){message(state,'Kies eerst een maand voor de facturenexport.',true);return;}zip.disabled=true;try{await downloadDocument('/api/owner/invoices/export.zip?month='+month,'RIG-facturen-'+month+'.zip','application/zip',13*1024*1024,state);}catch(error){message(state,error.message,true);}finally{if(current()&&zip.isConnected)zip.disabled=false;}});section.append(zip,el('p',state.month.value?'De factuurlijst en ZIP volgen de factuurdatum in deze maand.':'Kies hierboven een maand om een ZIP met originele facturen te downloaden.','finance-policy-note'));state.invoiceOutput=el('div','Facturen ophalen…');section.append(state.invoiceOutput);state.output.append(section);
  }
  state.output.append(el('p',`${data.paidPurchaseCount??0} bevestigde aankopen · ${data.purchasesWithoutReference??0} zonder gekoppelde referentie · ontvangen: ${euro(data.verifiedGrossReceiptsCents)}. Openstaand RIG-tegoed: ${euro(data.outstandingCreditLiabilityCents)}. Volledig werkelijk resultaat: nog onbekend.`));
  const files=el('div',undefined,'finance-toolbar');for(const [kind,label]of exports){const button=el('button','CSV · '+label);button.type='button';button.dataset.exportKind=kind;button.addEventListener('click',async()=>{button.disabled=true;try{await download(kind);}catch(error){message(state,error.message,true);}finally{if(current()&&button.isConnected)button.disabled=false;}});files.append(button);}state.output.append(files);
  state.output.append(el('p','CSV-bedragen staan in centen; Fal-ramingen in de ramingenexport ook in USD-micro-eenheden. Boek een tegoedaankoop en later videogebruik niet tweemaal als ontvangen geld. Een Fal-opwaardering is geen tweede verbruikskost.','finance-policy-note'));
  const formDetails=el('details',undefined,'finance-details');formDetails.append(el('summary','Referentie uit Accountable vastleggen'));const form=el('form',undefined,'finance-form');form.id='ownerAccountingDocumentForm';formDetails.append(form);
  const order=field(form,'Betaalde aankoop','ownerAccountingOrder','select');order.required=true;for(const purchase of data.purchases.filter(p=>p.currentlyPaid===true&&UUID.test(p.orderId||''))){const option=el('option',euro(purchase.orderAmountCents)+' · '+purchase.orderReference);option.value=purchase.orderId;order.append(option);}
  const ref=field(form,'Factuur- of boekingsreferentie uit Accountable','ownerAccountingReference');ref.required=true;ref.maxLength=80;
  const documentDate=field(form,'Datum van de registratie','ownerAccountingDate','date');documentDate.required=true;documentDate.value=documentDate.max=today();
  const recordType=field(form,'Soort registratie','ownerAccountingRecordType','select',recordTypes),deliveryStatus=field(form,'Zelf bijgehouden voortgang','ownerAccountingDelivery','select',delivery),note=field(form,'Eigen toelichting (optioneel)','ownerAccountingNote','textarea');note.maxLength=240;note.parentElement.classList.add('finance-wide');
  const correction=el('p','','finance-policy-note finance-wide'),submit=el('button','Referentie bewaren');submit.type='submit';submit.className='finance-wide';form.append(correction,submit);state.output.append(formDetails);
  let replacesDocumentId=null,pending=null,selectedInvoice=null;
  function selectPurchase(id){
   const purchase=data.purchases.find(p=>p.orderId===id);order.value=id;const document=purchase?.document&&data.documents.find(d=>d.id===purchase.document.id);selectedInvoice=purchase?.invoice&&INVOICE_NUMBER.test(purchase.invoice.number||'')?purchase.invoice:null;replacesDocumentId=document?.id??null;ref.value=document?.externalInvoiceReference??selectedInvoice?.number??'';documentDate.value=document?.documentDate??today();recordType.value=document?.recordType??'invoice';deliveryStatus.value=document?.deliveryStatus??'prepared';note.value=document?.note??'';pending=null;
   updateReference();
   correction.textContent=(replacesDocumentId?'Je voegt een correctie toe. De vorige registratie blijft bewaard. ':'')+(selectedInvoice?'De originele factuur bestaat al. Gebruik dit RIG-factuurnummer bij import. Kies Boekingsreferentie voor een ander extern registratienummer.':'Dit bewaart alleen jouw referentie. RIG bevestigt niet dat een factuur of Peppol-bericht is verzonden.');
  }
  function updateReference(){ref.readOnly=Boolean(selectedInvoice&&recordType.value==='invoice');if(ref.readOnly)ref.value=selectedInvoice.number;}
  recordType.addEventListener('change',()=>{if(selectedInvoice&&recordType.value==='accounting-entry'&&ref.value===selectedInvoice.number)ref.value='';updateReference();pending=null;});
  order.addEventListener('change',()=>selectPurchase(order.value));if(order.options.length)selectPurchase(order.value);else{submit.disabled=true;correction.textContent='Er zijn nog geen betaalde aankopen om aan Accountable te koppelen.';}
  const fields=()=>({orderId:order.value,externalInvoiceReference:ref.value,documentDate:documentDate.value,recordType:recordType.value,deliveryStatus:deliveryStatus.value,note:note.value,...(replacesDocumentId?{replacesDocumentId}:{})});watchForm(state,form);
  form.addEventListener('submit',async event=>{
   event.preventDefault();if(state.verifying||state.mutating||state.loading||!form.checkValidity())return;const value=fields();if(!UUID.test(value.orderId)||!value.externalInvoiceReference.trim()){message(state,'Kies een betaalde aankoop en vul de Accountable-referentie in.',true);return;}
   if(value.recordType!=='invoice'&&value.deliveryStatus==='peppol-sent-manually'){message(state,'Een Peppol-verzendstatus hoort bij een factuur.',true);return;}
   const key=JSON.stringify(value);if(!pending||pending.key!==key)pending={key,id:crypto.randomUUID()};const payload={idempotencyKey:pending.id,...value},unlock=formLock(form);message(state,'Bevestig het bewaren op je apparaat.');
   try{await protectedPost(state,form,'accounting-document',payload,'/api/owner/accounting/documents',()=>JSON.stringify(fields()));check();pending=null;await loadAccounting();message(state,'Referentie bewaard als jouw handmatige registratie. Dit heeft geen factuur of Peppol-bericht verstuurd.');onChanged();}
   catch(error){message(state,error.message||'De referentie is niet opgeslagen.',true);}finally{unlock();}
  });
  table(state.output,['Datum','Aankoop','Betaalstatus','Ontvangen','Accountable'],data.purchases.slice(0,200).map(purchase=>{const label=el('span',purchase.orderReference||purchase.orderId);label.append(el('small',purchase.paymentReference||'Nog geen betaalnummer'));if(purchase.invoice&&INVOICE_NUMBER.test(purchase.invoice.number||''))label.append(el('small','Originele factuur '+purchase.invoice.number));else if(['review-required','unavailable','not-eligible'].includes(purchase.invoiceIssueState)){const warning=el('small','Factuur controleren'+(issueReasons[purchase.invoiceIssueReason]?' · '+issueReasons[purchase.invoiceIssueReason]:''));warning.dataset.invoiceReview=purchase.orderId;label.append(warning);}else if(data.automaticInvoiceIssuance===true&&purchase.currentlyPaid===true)label.append(el('small','Factuur wordt voorbereid'));const doc=el('span',purchase.document?.externalInvoiceReference||'Nog niet gekoppeld');if(purchase.document)doc.append(el('small',(delivery[purchase.document.deliveryStatus]||purchase.document.deliveryStatus)+' · door jou geregistreerd'));if(purchase.currentlyPaid===true&&UUID.test(purchase.orderId||'')){const edit=el('button',purchase.document?'Referentie wijzigen':'Referentie toevoegen');edit.type='button';edit.addEventListener('click',()=>{selectPurchase(purchase.orderId);formDetails.open=true;ref.focus();});doc.append(edit);}return [date(purchase.creditedAt||purchase.createdAt),label,states[purchase.state]||purchase.state,euro(purchase.verifiedReceiptCents),doc];}),'Nog geen aankopen in deze periode.');
  if(data.hasMorePurchases)state.output.append(el('p','Dit overzicht toont 200 aankopen. Kies een maand of gebruik de volledige CSV-export.','finance-policy-note'));
  const list=el('ul');for(const check of data.checklist.slice(0,10))list.append(el('li',check.text));state.output.append(list);
 }
 async function downloadDocument(path,filename,type,max,state){
  const result=await response(path);if(!result.ok){let data;try{data=await result.json();}catch{}throw Error(data?.error||'Het document kon niet worden opgehaald.');}
  if((result.headers.get('content-type')||'').split(';',1)[0].trim().toLowerCase()!==type)throw Error('Het antwoord is geen geldig factuurbestand.');
  const blob=await result.blob();check();if(blob.size>max)throw Error('Dit bestand is te groot. Kies een afzonderlijke maand.');
  const url=URL.createObjectURL(blob);urls.add(url);const anchor=el('a');anchor.href=url;anchor.download=filename;document.body.append(anchor);anchor.click();anchor.remove();const timer=setTimeout(()=>{timers.delete(timer);URL.revokeObjectURL(url);urls.delete(url);},1000);timers.add(timer);message(state,'Originele factuur gedownload. Importeer als externe factuur in Accountable; maak geen tweede verkoopfactuur.');
 }
 async function loadInvoices(state,token,month){
  try{
   const data=await request('/api/owner/invoices'+(month?'?month='+month:''));check();if(token!==state.loadId||!state.invoiceOutput?.isConnected)return;
   if(!Array.isArray(data?.invoices)||data.accountableValidated!==false||data.peppolDeliveryVerified!==false)throw Error('De factuurgegevens konden niet worden gecontroleerd.');
   const rows=data.invoices.filter(item=>UUID.test(item?.id||'')&&UUID.test(item?.orderId||'')&&INVOICE_NUMBER.test(item?.number||'')&&Number.isSafeInteger(item.amountCents)&&item.currency==='EUR').slice(0,200);state.invoiceOutput.replaceChildren();
   table(state.invoiceOutput,['Factuurdatum','Originele factuur','Bedrag','Overdracht aan Accountable'],rows.map(item=>{const document=el('span',item.number),download=el('button','PDF downloaden');download.type='button';download.dataset.invoicePdf=item.id;download.addEventListener('click',async()=>{download.disabled=true;try{await downloadDocument('/api/owner/invoices/'+item.id+'/pdf',item.number+'.pdf','application/pdf',3*1024*1024,state);}catch(error){message(state,error.message,true);}finally{if(current()&&download.isConnected)download.disabled=false;}});document.append(download);const status=el('span',invoiceMail[item.mailState]||'Overdracht moet worden gecontroleerd');status.append(el('small','Boeking en Peppol-bezorging zijn niet bevestigd.'));return [date(item.issuedDate),document,euro(item.amountCents),status];}),'Nog geen uitgegeven facturen in deze periode.');
   if(data.hasMore)state.invoiceOutput.append(el('p','De lijst toont maximaal 200 facturen. Kies een afzonderlijke maand.','finance-policy-note'));
  }catch(error){if(current()&&token===state.loadId&&state.invoiceOutput?.isConnected)state.invoiceOutput.replaceChildren(el('p',error.message||'Facturen zijn tijdelijk niet beschikbaar.'));}
 }
 async function loadRecovery(){
  const state=recovery;if(!current()||!state)return;const token=++state.loadId;state.actionId++;state.loading=true;state.refresh.disabled=true;message(state,'Probleemgevallen en klantvragen ophalen…');
  try{
   const results=await Promise.allSettled([request('/api/owner/recovery'),request('/api/owner/support')]);check();if(token!==state.loadId)return;
   state.output.replaceChildren();let available=false;
   if(results[0].status==='fulfilled'&&Array.isArray(results[0].value?.cases)){renderCases(state,results[0].value.cases);available=true;}else state.output.append(el('p','Probleemgevallen konden niet worden opgehaald. Vernieuw om opnieuw te proberen.'));
   if(results[1].status==='fulfilled'&&Array.isArray(results[1].value?.cases)){renderSupport(state,results[1].value.cases);available=true;}else state.output.append(el('p','Klantvragen konden niet worden opgehaald. Vernieuw om opnieuw te proberen.'));
   state.loaded=available;message(state,available?'Bijgewerkt. Er is geen betaling of video opnieuw gestart.':'Het overzicht kon niet worden opgehaald.',!available);
  }catch(error){if(token===state.loadId)message(state,error.message,true);}finally{if(current()&&token===state.loadId){state.loading=false;state.refresh.disabled=false;}}
 }
 function renderCases(state,cases){
  state.output.append(el('h3','Betalingen en video’s in onderzoek'));if(!cases.length){state.output.append(el('p','Geen probleemgevallen aangetroffen.'));return;}
  for(const item of cases.slice(0,40)){
   if(!['payment','generation'].includes(item.kind)||!UUID.test(item.id||'')||!HASH.test(item.version||''))continue;
   const article=el('article',undefined,'finance-section');article.append(el('strong',(item.kind==='payment'?'Betaling':'Video')+' · '+item.id),el('p',(states[item.state]||item.state)+' · '+(item.fundingKind==='owner-provider'?'Eigen Fal-opdracht, geen klanttegoed':euro(item.amountCents))),el('p',item.nextStep||'Onderzoek de bestaande opdracht bij de aanbieder.'));if(item.providerRequestId)article.append(el('p','Verzoeknummer bij aanbieder: '+item.providerRequestId));
   for(const note of (item.notes||[]).slice(0,3))article.append(el('p',(caseStatuses[note.status]||note.status)+' · '+note.note,'finance-policy-note'));
   const form=el('form',undefined,'finance-form');form.dataset.recoveryKind=item.kind;form.dataset.caseId=item.id;const status=field(form,'Onderzoekstatus','recovery-status-'+item.id,'select',caseStatuses),note=field(form,'Onderzoeksnotitie','recovery-note-'+item.id,'textarea');note.required=true;note.maxLength=1000;note.parentElement.classList.add('finance-wide');const submit=el('button','Onderzoeksnotitie bewaren');submit.type='submit';form.append(submit);watchForm(state,form);let notePending=null;
   const noteFields=()=>({kind:item.kind,caseId:item.id,expectedVersion:item.version,status:status.value,note:note.value});
   form.addEventListener('submit',async event=>{event.preventDefault();if(state.verifying||state.mutating||state.loading||!form.checkValidity())return;const value=noteFields(),key=JSON.stringify(value);if(!notePending||notePending.key!==key)notePending={key,id:crypto.randomUUID()};const payload={idempotencyKey:notePending.id,...value},unlock=formLock(form);message(state,'Bevestig het bewaren van de onderzoeksnotitie.');try{await protectedPost(state,form,'recovery-note',payload,'/api/owner/recovery/notes',()=>JSON.stringify(noteFields()));await loadRecovery();message(state,'Onderzoeksnotitie bewaard. Tegoed en opdrachtstatus zijn niet gewijzigd.');}catch(error){message(state,error.message,true);}finally{unlock();}});article.append(form);
   if(item.kind==='payment'){
    const adopt=el('form',undefined,'finance-form');adopt.dataset.paymentCase=item.id;const id=field(adopt,'Mollie-betalingsnummer voor deze bestelling','recovery-payment-'+item.id);id.required=true;id.pattern='tr_[A-Za-z0-9]{6,80}';id.value=item.providerRequestId||'';const verify=el('button','Bestaande Mollie-betaling controleren');verify.type='submit';adopt.append(el('p','De server vergelijkt bedrag, profiel en bestelling bij Mollie. Alleen een bevestigde betaling kan het bijbehorende tegoed vrijgeven. Er wordt geen nieuwe betaling aangemaakt.','finance-policy-note finance-wide'),verify);watchForm(state,adopt);let paymentPending=null;
    adopt.addEventListener('submit',async event=>{event.preventDefault();if(state.verifying||state.mutating||state.loading||!adopt.checkValidity())return;const value=id.value,key=value;if(!paymentPending||paymentPending.key!==key)paymentPending={key,id:crypto.randomUUID()};const payload={orderId:item.id,idempotencyKey:paymentPending.id,expectedVersion:item.version,providerPaymentId:value},unlock=formLock(adopt);message(state,'Bevestig het controleren van de bestaande Mollie-betaling.');try{const result=await protectedPost(state,adopt,'recovery-payment',payload,'/api/owner/recovery/payments/'+item.id+'/adopt',()=>id.value,{idempotencyKey:payload.idempotencyKey,expectedVersion:payload.expectedVersion,providerPaymentId:payload.providerPaymentId});await loadRecovery();message(state,result.creditConfirmed===true?'Bestaande betaling gecontroleerd en tegoed bevestigd.':result.message||'De betaling blijft in onderzoek; bruikbaar tegoed is niet bevestigd.');onChanged();}catch(error){message(state,error.message,true);}finally{unlock();}});article.append(adopt);
   }
   state.output.append(article);
  }
 }
 function renderSupport(state,requests){
  state.output.append(el('h3','Ontvangen klantvragen'));if(!requests.length){state.output.append(el('p','Nog geen klantvragen ontvangen.'));return;}
  for(const item of requests.slice(0,50)){const article=el('article',undefined,'finance-section');article.append(el('strong',(item.kind==='withdrawal'?'Herroepingsverzoek':'Vraag over betaling')+' · '+(item.id||'')),el('p',date(item.createdAt)+' · aankoop '+(item.orderRequestId||item.orderId||'—')),el('p',euro(item.amountCents)+' · actuele betaalstatus: '+(states[item.currentOrderState]||item.currentOrderState||'onbekend')+(item.paymentId?' · '+item.paymentId:'')),el('p',item.message||'Geen toelichting meegegeven.'),el('small','Ontvangen verzoek; geen beslissing of terugbetaling uitgevoerd.'));state.output.append(article);}
 }
 const userTimestamp=value=>Number.isSafeInteger(value)&&value>=0&&!Number.isNaN(new Date(value).getTime());
 const userDate=value=>{if(value===null)return 'Nog niet bijgehouden';const parts=new Intl.DateTimeFormat('nl-BE',{timeZone:'Europe/Brussels',day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date(value)),part=type=>parts.find(item=>item.type===type)?.value;return `${part('day')}/${part('month')}/${part('year')} ${part('hour')}:${part('minute')}`;};
 function validUsers(data){
  return data?.profileTrackingAvailable===true&&Array.isArray(data.users)&&data.users.length<=25&&Number.isSafeInteger(data.totalCount)&&data.totalCount>=data.users.length&&(data.nextCursor===null||typeof data.nextCursor==='string'&&data.nextCursor.length>0&&data.nextCursor.length<=512)&&data.users.every(item=>item&&typeof item.id==='string'&&item.id.length>0&&item.id.length<=128&&typeof item.reference==='string'&&item.reference.length>0&&item.reference.length<=128&&(item.displayName===null||typeof item.displayName==='string'&&item.displayName.length<=200)&&(item.email===null||typeof item.email==='string'&&item.email.length<=254)&&userTimestamp(item.firstSeenAt)&&(item.lastActiveAt===null||userTimestamp(item.lastActiveAt)));
 }
 function userControls(state){
  const busy=state.loading||state.mutating===true;state.refresh.disabled=busy;state.previous.disabled=busy||!state.previousCursors.length;state.next.disabled=busy||!state.nextCursor;
  if(state.search)state.search.disabled=busy;for(const button of state.details.querySelectorAll('[data-tester-credit-submit]'))button.disabled=busy||state.credits?.loading===true||state.credits?.verified!==true;
 }
 async function loadUsers({query=users?.query||'',cursor=null,previousCursors=[],page=1}={}){
  const state=users;if(!current()||!state||state.mutating)return;const token=++state.loadId;state.loading=true;userControls(state);state.output.setAttribute('aria-busy','true');message(state,'Gebruikers ophalen…');
  try{
   const params=new URLSearchParams({limit:'25'});if(query)params.set('q',query);if(cursor)params.set('cursor',cursor);
   const data=await request('/api/owner/users?'+params);if(token!==state.loadId)return;
   if(!validUsers(data)||data.nextCursor!==null&&data.nextCursor===cursor)throw Error('Het gebruikersoverzicht kon niet worden gecontroleerd. Probeer opnieuw.');
   state.loaded=true;state.data=data;state.query=query;state.cursor=cursor;state.previousCursors=previousCursors;state.page=page;state.nextCursor=data.nextCursor;renderUsers(state,data);
   message(state,'Bijgewerkt. Tijden staan in de tijdzone van Brussel.');
  }catch(error){if(token===state.loadId)message(state,(error.message||'De gebruikers konden niet worden opgehaald.')+(state.loaded?' De eerder opgehaalde gegevens blijven staan.':''),true);}
  finally{if(current()&&token===state.loadId){state.loading=false;state.output.setAttribute('aria-busy','false');userControls(state);}}
 }
 function renderUsers(state,data){
  state.output.replaceChildren();state.output.append(el('p',`${data.totalCount} ${data.totalCount===1?'gebruiker':'gebruikers'}${state.query?' voor “'+state.query+'”':''} · pagina ${state.page}`,'owner-users-count'));
  if(!data.users.length){state.output.append(el('p',state.query?'Geen gebruikers gevonden voor deze zoekopdracht.':'Nog geen gebruikers gevonden.','finance-empty'));return;}
  const list=el('ul',undefined,'owner-users-list');
  for(const item of data.users){
   const row=el('li',undefined,'owner-user-card'),identity=el('div',undefined,'owner-user-identity'),dates=el('dl',undefined,'owner-user-dates');row.dataset.ownerUser=item.id;
   const kind=state.credits?.verified?state.credits.data.excludedAccounts?.find(account=>account.userId===item.id)?.kind:null,role=kind==='owner'?'Eigenaarsaccount':kind==='google-play-review'?'Google Play-reviewaccount':null;
   identity.append(el('strong',item.displayName?.trim()||role||'Naam nog niet gedeeld'));if(role&&item.displayName?.trim())identity.append(el('small',role));if(item.email?.trim())identity.append(el('span',item.email));identity.append(el('small',item.reference));
   for(const [label,value]of [['Eerste bezoek',item.firstSeenAt],['Laatst actief',item.lastActiveAt]]){const pair=el('div');pair.append(el('dt',label),el('dd',userDate(value)));dates.append(pair);}
   row.append(identity,dates);renderTesterCredit(state,item,identity);list.append(row);
  }
  state.output.append(list);
 }
 const TESTER_CAMPAIGN='play-closed-20261125',TESTER_AMOUNT=500,TESTER_RECIPIENTS=13;
 const testerUser=value=>typeof value==='string'&&/^u-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(value);
 function validTesterCredits(data){
  const reserved=data?.reservedCents??0;
  return Number.isSafeInteger(reserved)&&reserved>=0&&reserved%500===0&&data?.campaign===TESTER_CAMPAIGN&&data.amountCents===TESTER_AMOUNT&&[12,TESTER_RECIPIENTS].includes(data.maxRecipients)&&data.budgetCents===data.maxRecipients*TESTER_AMOUNT&&Array.isArray(data.grants)&&data.grants.length<=data.maxRecipients&&data.recipientCount===data.grants.length&&data.issuedCents===data.recipientCount*TESTER_AMOUNT&&data.remainingCents===data.budgetCents-data.issuedCents-reserved&&data.remainingCents>=0&&data.remainingRecipients===data.remainingCents/500&&new Set(data.grants.map(item=>item.userId)).size===data.grants.length&&data.grants.every(item=>UUID.test(item.id||'')&&testerUser(item.userId)&&item.amountCents===TESTER_AMOUNT&&userTimestamp(item.createdAt))&&(data.excludedUserIds===undefined||Array.isArray(data.excludedUserIds)&&data.excludedUserIds.length<=2&&data.excludedUserIds.every(testerUser))&&(data.excludedAccounts===undefined||Array.isArray(data.excludedAccounts)&&data.excludedAccounts.length<=2&&data.excludedAccounts.every(account=>account&&testerUser(account.userId)&&['owner','google-play-review'].includes(account.kind)&&data.excludedUserIds?.includes(account.userId))&&new Set(data.excludedAccounts.map(account=>account.userId)).size===data.excludedAccounts.length);
 }
 async function loadTesterCredits(state){
  const credits=state.credits;if(!current()||!credits||credits.loading||state.mutating)return false;
  const token=++credits.loadId;credits.loading=true;credits.verified=false;credits.refresh.disabled=true;userControls(state);message(credits,'Testtegoed ophalen…');
  try{
   const data=await request('/api/owner/tester-credits');if(token!==credits.loadId)return false;
   if(!validTesterCredits(data))throw Error('Het testtegoed kon niet worden gecontroleerd.');
   credits.data=data;credits.verified=true;credits.policy.textContent=`Eenmalig €5 per tester, voor maximaal ${data.maxRecipients} testers (${euro(data.budgetCents)} totaal). Jij betaalt de verwerking. De tester ziet vóór elke video de prijs en beslist zelf.`;message(credits,`${euro(data.issuedCents)} van ${euro(data.budgetCents)} toegekend · nog ${data.remainingRecipients} ${data.remainingRecipients===1?'tester':'testers'}.`);
   if(state.data)renderUsers(state,state.data);return true;
  }catch(error){if(current()&&token===credits.loadId){message(credits,(error.message||'Testtegoed ophalen is niet gelukt.')+' Vernieuw dit onderdeel voordat je tegoed geeft.',true);if(state.data)renderUsers(state,state.data);}return false;
  }finally{if(current()&&token===credits.loadId){credits.loading=false;credits.refresh.disabled=false;userControls(state);}}
 }
 function renderTesterCredit(state,item,identity){
  const credits=state.credits;if(!credits?.details.open||!credits.verified||!testerUser(item.id))return;
  const data=credits.data,grant=data.grants.find(value=>value.userId===item.id);
  if(grant){const confirmed=el('span','€5 testtegoed toegekend · '+userDate(grant.createdAt));confirmed.dataset.testerCreditGranted=item.id;identity.append(confirmed);return;}
  if(data.excludedUserIds?.includes(item.id))return;
  if(!data.remainingRecipients){identity.append(el('span','Het testbudget is volledig toegekend.'));return;}
  const form=el('form',undefined,'finance-toolbar'),button=el('button','Geef €5 testtegoed');form.dataset.testerCreditUser=item.id;button.type='submit';button.dataset.testerCreditSubmit=item.id;button.disabled=state.loading||state.mutating||credits.loading;form.append(button);identity.append(form);
  form.addEventListener('submit',async event=>{
   event.preventDefault();if(!current()||state.loading||state.mutating||credits.loading||!credits.verified||!form.isConnected)return;
   let idempotencyKey=credits.keys.get(item.id);if(!idempotencyKey){idempotencyKey=crypto.randomUUID();credits.keys.set(item.id,idempotencyKey);}
   const payload={idempotencyKey,userId:item.id,amountCents:TESTER_AMOUNT,campaign:TESTER_CAMPAIGN};message(credits,'Bevestig €5 testtegoed voor '+(item.displayName?.trim()||item.reference)+'.');
   const pending=protectedPost(state,form,'tester-credit',payload,'/api/owner/tester-credits',()=>item.id);userControls(state);
   try{
    const result=await pending;
    if(result?.recorded!==true||result.userId!==item.id||result.amountCents!==TESTER_AMOUNT||result.currency!=='EUR'||!UUID.test(result.id||''))throw Error('De bijschrijving is nog niet bevestigd.');
    const verified=await loadTesterCredits(state);
    if(verified){if(!credits.data.grants.some(value=>value.userId===item.id))throw Error('De bijschrijving is nog niet teruggevonden.');message(credits,'€5 testtegoed toegekend. De tester kiest zelf hoe het wordt gebruikt.');onChanged();}
   }catch(error){
    if(current()){credits.verified=false;message(credits,(error.message||'De bijschrijving is niet bevestigd.')+' Vernieuw het testtegoed om de uitkomst te controleren.',true);}
   }finally{if(current())userControls(state);}
  });
 }
 function mountTesterCredits(state){
  const details=el('details',undefined,'finance-details'),status=el('p','Open dit onderdeel om het testbudget te controleren.','finance-status'),refresh=el('button','Testtegoed vernieuwen'),bar=el('div',undefined,'finance-toolbar'),policy=el('p','Eenmalig €5 per tester. Open dit onderdeel om het beschikbare testbudget te controleren.','finance-policy-note');details.id='ownerTesterCredits';status.setAttribute('role','status');status.setAttribute('aria-live','polite');refresh.type='button';bar.append(refresh);details.append(el('summary','Testtegoed'),policy,bar,status);state.status.after(details);state.credits={details,status,refresh,policy,loadId:0,loading:false,verified:false,data:null,keys:new Map()};
  details.addEventListener('toggle',()=>{if(!current())return;if(details.open&&!state.credits.verified)void loadTesterCredits(state);else if(state.data)renderUsers(state,state.data);});refresh.addEventListener('click',()=>void loadTesterCredits(state));
 }
 function mountUsers(container){
  const state=users=panel(container,'Gebruikers');state.details.id='ownerUsers';state.query='';state.cursor=null;state.previousCursors=[];state.page=1;state.nextCursor=null;state.output.classList.add('owner-users-output');
  const searchForm=el('form',undefined,'finance-toolbar owner-users-search');searchForm.setAttribute('role','search');const search=state.search=field(searchForm,'Zoek op naam, e-mail of referentie','ownerUsersSearch','search');search.maxLength=100;search.autocomplete='off';search.spellcheck=false;const submit=el('button','Zoeken');submit.type='submit';searchForm.append(submit);state.bar.before(searchForm);
  state.details.insertBefore(el('p','Hier staan accounts die zich in RIG hebben aangemeld. De inschrijving voor de Google Play-test is een aparte stap. Laat iedere tester RIG openen en met zijn eigen ChatGPT-account aanmelden. Naam en e-mail verschijnen voor zover ChatGPT ze deelt; zonder die gegevens kun je op de RIG-referentie zoeken.','finance-policy-note'),searchForm);
  state.previous=el('button','Vorige pagina');state.next=el('button','Volgende pagina');state.previous.type=state.next.type='button';state.previous.dataset.usersPrevious='true';state.next.dataset.usersNext='true';state.refresh.dataset.usersRefresh='true';state.bar.append(state.previous,state.next);mountTesterCredits(state);userControls(state);
  state.details.addEventListener('toggle',()=>{if(current()&&users===state&&state.details.open&&!state.loaded&&!state.loading)void loadUsers();});state.refresh.addEventListener('click',()=>void loadUsers());
  searchForm.addEventListener('submit',event=>{event.preventDefault();if(!current())return;const query=search.value.trim();if(query.length>100){message(state,'Gebruik maximaal 100 tekens om te zoeken.',true);return;}void loadUsers({query});});
  state.previous.addEventListener('click',()=>{if(state.loading||!state.previousCursors.length)return;void loadUsers({query:state.query,cursor:state.previousCursors.at(-1),previousCursors:state.previousCursors.slice(0,-1),page:state.page-1});});
  state.next.addEventListener('click',()=>{if(state.loading||!state.nextCursor)return;void loadUsers({query:state.query,cursor:state.nextCursor,previousCursors:[...state.previousCursors,state.cursor],page:state.page+1});});
 }
 function validCodeStatus(data){
  if(data?.campaign!==TESTER_CAMPAIGN||data.amountCents!==500||data.maxCodes!==12||data.maxRecipients!==13||data.budgetCents!==6500||!Array.isArray(data.codes)||data.codes.length>12)return false;
  const amounts=['issuedCents','reservedCents','remainingCents'];
  if(!amounts.every(key=>Number.isSafeInteger(data[key])&&data[key]>=0&&data[key]<=6500&&data[key]%500===0)||data.issuedCents+data.reservedCents+data.remainingCents!==6500)return false;
  if(data.remainingCodes!==Math.min(12-data.codes.length,data.remainingCents/500)||data.reservedCents!==data.codes.filter(item=>item.state==='available').length*500)return false;
  return new Set(data.codes.map(item=>item.codeId)).size===data.codes.length&&data.codes.every(item=>UUID.test(item.codeId||'')&&UUID.test(item.lastIdempotencyKey||'')&&Number.isSafeInteger(item.version)&&item.version>=1&&userTimestamp(item.createdAt)&&userTimestamp(item.updatedAt)&&item.updatedAt>=item.createdAt&&(item.state==='available'&&item.redeemedAt===null&&item.userId===null||item.state==='redeemed'&&userTimestamp(item.redeemedAt)&&testerUser(item.userId)));
 }
 function codeControls(state){
  const busy=state.loading||state.mutating;state.refresh.disabled=Boolean(busy);
  for(const button of state.output.querySelectorAll('button[data-code-issue]'))button.disabled=Boolean(busy||!state.verified);
 }
 async function loadCodes(){
  const state=codes;if(!current()||!state||state.loading||state.mutating)return false;
  const token=++state.loadId;state.loading=true;state.verified=false;codeControls(state);message(state,'Testcodes controleren…');
  try{const data=await request('/api/owner/tester-credit-codes');if(token!==state.loadId)return false;if(!validCodeStatus(data))throw Error('Het codebudget kon niet worden gecontroleerd.');
   state.data=data;state.loaded=true;state.verified=true;
   if(state.shown&&!data.codes.some(item=>item.codeId===state.shown.codeId&&item.lastIdempotencyKey===state.shown.key&&item.state==='available'))state.shown=null;
   renderCodes(state);message(state,`${data.codes.length} van 12 codes aangemaakt · ${data.remainingCodes} nieuwe codes beschikbaar.`);return true;
  }catch(error){if(current()&&token===state.loadId)message(state,error.message||'De testcodes konden niet worden opgehaald.',true);return false;}
  finally{if(current()&&token===state.loadId){state.loading=false;codeControls(state);}}
 }
 async function issueCode(state,form,codeId){
  if(!current()||state.loading||state.mutating||!state.verified||!form.isConnected)return;
  if(!state.pending){
   const raw='RIG-'+Array.from(crypto.getRandomValues(new Uint8Array(16)),byte=>byte.toString(16).padStart(2,'0')).join('').toUpperCase();
   state.pending={raw,payload:{idempotencyKey:crypto.randomUUID(),codeId:codeId||crypto.randomUUID(),codeHash:null,amountCents:500,campaign:TESTER_CAMPAIGN}};
  }
  const pending=state.pending;state.shown=null;const unlock=formLock(form);state.mutating=true;codeControls(state);
  try{
   if(!pending.payload.codeHash){const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(pending.raw));check();pending.payload.codeHash=Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('');}
   state.mutating=false;message(state,'Bevestig één code van €5 op je apparaat.');
   const result=await protectedPost(state,form,'tester-code-issue',pending.payload,'/api/owner/tester-credit-codes',()=>state.pending===pending?pending.payload.idempotencyKey:'changed');codeControls(state);
   if(result?.recorded!==true||result.codeId!==pending.payload.codeId||result.amountCents!==500||result.currency!=='EUR'||result.campaign!==TESTER_CAMPAIGN||typeof result.replayed!=='boolean'||typeof result.current!=='boolean'||!Number.isSafeInteger(result.version)||result.version<1||!['available','redeemed','replaced'].includes(result.state))throw Error('De code-uitgifte is nog niet bevestigd.');
   if(result.current&&result.state==='available')state.shown={raw:pending.raw,codeId:result.codeId,key:pending.payload.idempotencyKey};
   state.pending=null;const verified=await loadCodes();if(!verified){state.shown=null;renderCodes(state);return;}
   if(state.shown)message(state,'Code klaar. Kopieer hem privé voor één tester; je kunt de volgende code op een andere dag maken.');
   else message(state,'Deze uitgifte is verwerkt, maar de code is inmiddels gebruikt of vervangen. Er is geen extra €5 toegekend.');
   onChanged();
  }catch(error){if(current()){state.verified=false;renderCodes(state);message(state,(error.message||'De uitgifte kon niet worden bevestigd.')+' Vernieuw eerst de testcodes. Probeer daarna dezelfde uitgifte opnieuw.',true);}}
  finally{state.mutating=false;unlock();if(current())codeControls(state);}
 }
 function renderCodes(state){
  state.output.replaceChildren();const data=state.data;if(!data)return;
  state.output.append(el('p',`${euro(data.reservedCents)} gereserveerd voor ongebruikte codes · ${euro(data.issuedCents)} testtegoed geactiveerd of rechtstreeks toegekend.`,'finance-policy-note'));
  if(state.shown){
   const box=el('section',undefined,'finance-section'),label=el('label',undefined,'finance-field'),input=el('input'),copy=el('button','Kopieer code'),bar=el('div',undefined,'finance-toolbar');input.type='text';input.value=state.shown.raw;input.readOnly=true;input.autocomplete='off';input.spellcheck=false;input.dataset.testerCodeValue='true';label.append(el('span','Code voor je tester'),input);copy.type='button';copy.dataset.copyTesterCode='true';bar.append(copy);
   copy.addEventListener('click',async()=>{const shown=state.shown;if(!shown||!current())return;try{await navigator.clipboard.writeText(shown.raw);check();if(state.shown===shown)message(state,'Code gekopieerd. Deel hem privé met één tester.');}catch{if(current()&&input.isConnected){input.focus();input.select();message(state,'De code is geselecteerd. Kopieer hem met je toetsenbord.');}}});
   box.append(label,bar,el('p','Bewaar deze code privé. RIG bewaart alleen een beveiligde afdruk. Bij verlies kun je de ongebruikte code vervangen.','finance-policy-note'));state.output.append(box);
  }
  const issueForm=(label,codeId,attribute)=>{const form=el('form',undefined,'finance-toolbar'),button=el('button',label);button.type='submit';button.dataset.codeIssue=attribute;form.append(button);form.addEventListener('submit',event=>{event.preventDefault();void issueCode(state,form,codeId);});return form;};
  if(state.pending)state.output.append(issueForm('Controleer dezelfde code-uitgifte',state.pending.payload.codeId,'retry'));
  else if(data.remainingCodes>0)state.output.append(issueForm('Maak één code van €5',null,'new'));
  else state.output.append(el('p','Alle codeplaatsen of het beschikbare testbudget zijn gereserveerd.'));
  for(const [index,item]of data.codes.entries()){
   const row=el('article',undefined,'finance-section');row.dataset.testerCodeId=item.codeId;
   row.append(el('strong','Code '+(index+1)+' · '+(item.state==='redeemed'?'€5 geactiveerd':'Nog niet gebruikt')),el('small','Aangemaakt '+userDate(item.createdAt)));
   if(item.state==='redeemed')row.append(el('p','Geactiveerd '+userDate(item.redeemedAt)));
   else if(!state.pending)row.append(issueForm('Vervang deze ongebruikte code',item.codeId,item.codeId));
   state.output.append(row);
  }
  codeControls(state);
 }
 function mountCodes(container){
  const state=codes=panel(container,'Testcodes');state.details.id='ownerTesterCodes';state.verified=false;state.data=null;state.pending=null;state.shown=null;
  state.bar.before(el('p','Maak wanneer je wilt één eenmalige code van €5. Geef elke tester zijn eigen code. De tester activeert die in de Android-app en kiest zelf waarvoor hij het tegoed gebruikt. Maximaal twaalf codes; geen dagelijkse aanvulling.','finance-policy-note'));
  state.details.addEventListener('toggle',()=>{if(current()&&state.details.open&&!state.loaded&&!state.loading)void loadCodes();});state.refresh.addEventListener('click',()=>void loadCodes());
 }
 const audiences={tester:'Tester',customer:'Klant'};
 const ownerCodeAmount=value=>Number.isSafeInteger(value)&&value>=100&&value<=5000&&value%100===0;
 function validCreditCode(item){
  return item&&UUID.test(item.codeId||'')&&ownerCodeAmount(item.amountCents)&&Number.isSafeInteger(item.maxPerUser)&&item.maxPerUser>=1&&item.maxPerUser<=20&&Object.hasOwn(audiences,item.audience)&&typeof item.label==='string'&&[...item.label].length<=60&&userTimestamp(item.createdAt)
   &&(item.state==='available'&&item.redeemedAt===null&&item.userId===null||item.state==='redeemed'&&userTimestamp(item.redeemedAt)&&testerUser(item.userId));
 }
 function validCreditCodeStatus(data){
  return data?.currency==='EUR'&&data.minAmountCents===100&&data.maxAmountCents===5000&&data.maxPerUserLimit===20&&Array.isArray(data.codes)&&data.codes.length<=200&&data.codes.every(validCreditCode)
   &&new Set(data.codes.map(item=>item.codeId)).size===data.codes.length
   &&Number.isSafeInteger(data.totalCodes)&&data.totalCodes>=data.codes.length&&(data.totalCodes===data.codes.length||data.codes.length===200)
   &&totalMatches(data.redeemedCents,data.codes,'redeemed',data.totalCodes===data.codes.length)&&totalMatches(data.reservedCents,data.codes,'available',data.totalCodes===data.codes.length);
 }
 // With more than 200 codes only the newest are listed; the server totals cover all of them.
 function totalMatches(total,codes,state,complete){
  const listed=codes.filter(item=>item.state===state).reduce((sum,item)=>sum+item.amountCents,0);
  return Number.isSafeInteger(total)&&(complete?total===listed:total>=listed);
 }
 function creditCodeControls(state){
  const busy=state.loading||state.mutating;state.refresh.disabled=Boolean(busy);
  for(const node of state.form.querySelectorAll('input,select,button'))node.disabled=Boolean(busy||!state.verified||state.pending&&node!==state.submit&&node!==state.discard);
  if(state.discard)state.discard.hidden=!state.pending;
 }
 async function loadCreditCodes(){
  const state=creditCodes;if(!current()||!state||state.loading||state.mutating)return false;
  const token=++state.loadId;state.loading=true;state.verified=false;creditCodeControls(state);message(state,'Tegoedcodes controleren…');
  try{const data=await request('/api/owner/credit-codes');if(token!==state.loadId)return false;if(!validCreditCodeStatus(data))throw Error('De tegoedcodes konden niet worden gecontroleerd.');
   state.data=data;state.loaded=true;state.verified=true;
   if(state.shown&&data.totalCodes===data.codes.length&&!data.codes.some(item=>item.codeId===state.shown.codeId&&item.state==='available'))state.shown=null;
   renderCreditCodes(state);message(state,`${data.codes.filter(item=>item.state==='available').length} ongebruikte codes · ${euro(data.redeemedCents)} ingewisseld.`);return true;
  }catch(error){if(current()&&token===state.loadId)message(state,error.message||'De tegoedcodes konden niet worden opgehaald.',true);return false;}
  finally{if(current()&&token===state.loadId){state.loading=false;creditCodeControls(state);}}
 }
 async function issueCreditCode(state){
  const form=state.form;if(!current()||state.loading||state.mutating||!state.verified||!form.isConnected)return;
  if(!state.pending){
   const amountCents=Number(state.amount.value)*100,maxPerUser=Number(state.maxPerUser.value),audience=state.audience.value,label=state.label.value.trim();
   if(!ownerCodeAmount(amountCents)||!Number.isSafeInteger(maxPerUser)||maxPerUser<1||maxPerUser>20||!Object.hasOwn(audiences,audience)||[...label].length>60||/[\u0000-\u001f\u007f]/.test(label)){message(state,'Kies €1 tot €50 in hele euro’s, 1 tot 20 codes per persoon en een notitie van hoogstens 60 tekens.',true);return;}
   const raw='RIG-'+Array.from(crypto.getRandomValues(new Uint8Array(16)),byte=>byte.toString(16).padStart(2,'0')).join('').toUpperCase();
   state.pending={raw,payload:{idempotencyKey:crypto.randomUUID(),codeId:crypto.randomUUID(),codeHash:null,amountCents,maxPerUser,audience,label}};
  }
  const pending=state.pending;state.shown=null;const unlock=formLock(form);state.mutating=true;creditCodeControls(state);
  try{
   if(!pending.payload.codeHash){const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(pending.raw));check();pending.payload.codeHash=Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('');}
   state.mutating=false;message(state,`Bevestig een code van ${euro(pending.payload.amountCents)} op je apparaat.`);
   const result=await protectedPost(state,form,'owner-credit-code',pending.payload,'/api/owner/credit-codes',()=>state.pending===pending?pending.payload.idempotencyKey:'changed');creditCodeControls(state);
   if(result?.recorded!==true||result.codeId!==pending.payload.codeId||result.amountCents!==pending.payload.amountCents||result.currency!=='EUR'||typeof result.replayed!=='boolean'||!['available','redeemed'].includes(result.state))throw Error('De code-uitgifte is nog niet bevestigd.');
   if(result.state==='available')state.shown={raw:pending.raw,codeId:result.codeId};
   state.pending=null;const verified=await loadCreditCodes();if(!verified){renderCreditCodes(state);if(state.shown)message(state,'Code klaar, maar het overzicht kon niet worden vernieuwd. Kopieer de code nu: RIG kan hem later niet meer tonen.',true);return;}
   message(state,state.shown?'Code klaar. Kopieer hem en deel hem privé met één persoon.':'Deze uitgifte is verwerkt, maar de code is al ingewisseld.');
   onChanged();
  }catch(error){if(current()){state.verified=false;renderCreditCodes(state);message(state,(error.message||'De uitgifte kon niet worden bevestigd.')+' Vernieuw eerst de tegoedcodes. Probeer daarna dezelfde uitgifte opnieuw.',true);}}
  finally{state.mutating=false;unlock();if(current())creditCodeControls(state);}
 }
 function renderCreditCodes(state){
  state.output.replaceChildren();const data=state.data;
  if(state.shown){
   const box=el('section',undefined,'finance-section'),label=el('label',undefined,'finance-field'),input=el('input'),copy=el('button','Kopieer code'),bar=el('div',undefined,'finance-toolbar');input.type='text';input.value=state.shown.raw;input.readOnly=true;input.autocomplete='off';input.spellcheck=false;input.dataset.creditCodeValue='true';label.append(el('span','Nieuwe tegoedcode'),input);copy.type='button';copy.dataset.copyCreditCode='true';bar.append(copy);
   copy.addEventListener('click',async()=>{const shown=state.shown;if(!shown||!current())return;try{await navigator.clipboard.writeText(shown.raw);check();if(state.shown===shown)message(state,'Code gekopieerd. Deel hem privé met één persoon.');}catch{if(current()&&input.isConnected){input.focus();input.select();message(state,'De code is geselecteerd. Kopieer hem met je toetsenbord.');}}});
   box.append(label,bar,el('p','Bewaar deze code privé. RIG bewaart alleen een beveiligde afdruk en kan hem later niet meer tonen.','finance-policy-note'));state.output.append(box);
  }
  if(state.pending){
   // Retrying must send exactly the confirmed request, so the form shows it instead of new edits.
   const p=state.pending.payload;state.amount.value=String(p.amountCents/100);state.maxPerUser.value=String(p.maxPerUser);state.audience.value=p.audience;state.label.value=p.label;
   state.submit.textContent='Controleer dezelfde code-uitgifte';
  }else state.submit.textContent='Maak code';
  creditCodeControls(state);
  if(!data)return;
  state.output.append(el('p',`${euro(data.reservedCents)} in ongebruikte codes · ${euro(data.redeemedCents)} ingewisseld.`+(data.totalCodes>data.codes.length?` De nieuwste ${data.codes.length} van ${data.totalCodes} codes staan hieronder.`:''),'finance-policy-note'));
  table(state.output,['Bedrag','Voor','Notitie','Per persoon','Status','Aangemaakt'],data.codes.map(item=>[euro(item.amountCents),audiences[item.audience],item.label||'—',`max. ${item.maxPerUser}`,item.state==='redeemed'?'Ingewisseld '+userDate(item.redeemedAt):'Nog niet gebruikt',userDate(item.createdAt)]),'Nog geen tegoedcodes gemaakt.');
 }
 function mountCreditCodes(container){
  const state=creditCodes=panel(container,'Tegoedcodes');state.details.id='ownerCreditCodes';state.verified=false;state.data=null;state.pending=null;state.shown=null;
  state.bar.before(el('p','Maak een eenmalige code voor een klant of tester. Jij kiest het bedrag en hoeveel tegoedcodes één persoon in totaal mag inwisselen. De persoon wisselt de code in de RIG-app in. Elke code bevestig je met je passkey.','finance-policy-note'));
  const form=state.form=el('form',undefined,'finance-toolbar');form.dataset.creditCodeForm='true';
  state.amount=field(form,'Bedrag (€)','ownerCreditCodeAmount','number');state.amount.min='1';state.amount.max='50';state.amount.step='1';state.amount.value='5';
  state.maxPerUser=field(form,'Max. codes per persoon','ownerCreditCodeMax','number');state.maxPerUser.min='1';state.maxPerUser.max='20';state.maxPerUser.step='1';state.maxPerUser.value='3';
  state.audience=field(form,'Voor','ownerCreditCodeAudience','select',audiences);
  state.label=field(form,'Notitie (optioneel)','ownerCreditCodeLabel');state.label.maxLength=60;
  state.submit=el('button','Maak code');state.submit.type='submit';state.submit.dataset.creditCodeIssue='true';
  state.discard=el('button','Andere code maken');state.discard.type='button';state.discard.dataset.creditCodeDiscard='true';state.discard.hidden=true;
  state.discard.addEventListener('click',()=>{if(!current()||state.loading||state.mutating||!state.pending)return;
   state.pending=null;renderCreditCodes(state);message(state,'Vorige uitgifte losgelaten. Was die toch al bevestigd, dan kan niemand die code gebruiken: alleen deze pagina kende de tekst.');});
  form.append(state.submit,state.discard);
  form.addEventListener('submit',event=>{event.preventDefault();void issueCreditCode(state);});
  state.status.before(form);creditCodeControls(state);
  state.details.addEventListener('toggle',()=>{if(current()&&state.details.open&&!state.loaded&&!state.loading)void loadCreditCodes();});state.refresh.addEventListener('click',()=>void loadCreditCodes());
 }
 const serviceReasons={sexual:'Seksuele inhoud',violence:'Geweld',hate:'Haat of discriminatie',unsafe:'Onveilige inhoud',other:'Andere inhoudsmelding'};
 const serviceCursor=value=>value===null||typeof value==='string'&&/^\d{1,16}\.[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(value);
 function validServiceRequest(item){
  const common=item&&UUID.test(item.id||'')&&['account-deletion','video-report'].includes(item.type)&&item.status==='pending'&&item.actionPerformed===false&&typeof item.replayed==='boolean'&&userTimestamp(item.createdAt)&&typeof item.acknowledgement==='string'&&item.acknowledgement.length>0&&item.acknowledgement.length<=500&&/^u-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(item.userId||'')&&(item.displayName===null||typeof item.displayName==='string'&&item.displayName.length<=120)&&(item.email===null||typeof item.email==='string'&&item.email.length<=254)&&typeof item.details==='string'&&[...item.details].length<=1000;
  if(!common)return false;
  return item.type==='account-deletion'?item.reason===null&&!item.jobId:Object.hasOwn(serviceReasons,item.reason)&&UUID.test(item.jobId||'');
 }
 function serviceControls(state){state.refresh.disabled=state.loading;state.previous.disabled=state.loading||!state.previousCursors.length;state.next.disabled=state.loading||!state.nextCursor;}
 async function loadServices({cursor=null,previousCursors=[]}={}){
  const state=services;if(!current()||!state||state.loading||!serviceCursor(cursor))return;const token=++state.loadId;state.loading=true;serviceControls(state);message(state,'Verzoeken ophalen…');
  try{
   const data=await request('/api/owner/account-service-requests'+(cursor?'?cursor='+encodeURIComponent(cursor):''));
   if(!current()||services!==state||token!==state.loadId)return;
   if(data?.limit!==50||!Array.isArray(data.requests)||data.requests.length>50||!data.requests.every(validServiceRequest)||!serviceCursor(data.nextCursor)||data.nextCursor!==null&&data.nextCursor===cursor)throw Error('Het verzoekenoverzicht kon niet worden gecontroleerd.');
   state.loaded=true;state.cursor=cursor;state.previousCursors=previousCursors;state.nextCursor=data.nextCursor;state.output.replaceChildren();
   if(!data.requests.length)state.output.append(el('p','Geen open account- of videomeldingen op deze pagina.','finance-empty'));
   for(const item of data.requests){
    const article=el('article',undefined,'finance-section');article.dataset.accountServiceRequest=item.id;
    article.append(el('h3',item.type==='account-deletion'?'Accountverwijdering aangevraagd':'Video gemeld'),el('p','Ontvangen: '+userDate(item.createdAt)),el('p','Referentie: '+item.id),el('strong',item.displayName||'Naam nog niet gedeeld'));
    if(item.email)article.append(el('p',item.email));article.append(el('small',item.userId));
    if(item.jobId)article.append(el('p','Video: '+item.jobId),el('p',serviceReasons[item.reason]));
    if(item.details)article.append(el('p',item.details));
    article.append(el('p',item.acknowledgement),el('p','Handmatige opvolging nodig. Dit verzoek heeft nog geen gegevens verwijderd, terugbetaling uitgevoerd of account afgesloten.','finance-policy-note'));
    state.output.append(article);
   }
   message(state,'Bijgewerkt. De oudste open verzoeken staan eerst. Controleer identiteit, lopende opdrachten en noodzakelijke bewaarplichten vóór de afhandeling.');
  }catch(error){if(current()&&services===state&&token===state.loadId)message(state,error.message||'Verzoeken ophalen is niet gelukt.',true);}
  finally{if(current()&&services===state&&token===state.loadId){state.loading=false;serviceControls(state);}}
 }
 function mountServices(container){
  const state=services=panel(container,'Account- en videomeldingen');state.details.id='ownerAccountServices';state.cursor=null;state.previousCursors=[];state.nextCursor=null;
  state.previous=el('button','Vorige verzoeken');state.next=el('button','Volgende verzoeken');state.previous.type=state.next.type='button';state.previous.dataset.servicePrevious='true';state.next.dataset.serviceNext='true';state.refresh.dataset.serviceRefresh='true';state.bar.append(state.previous,state.next);serviceControls(state);
  state.details.addEventListener('toggle',()=>{if(current()&&services===state&&state.details.open&&!state.loaded&&!state.loading)void loadServices();});state.refresh.addEventListener('click',()=>void loadServices());
  state.previous.addEventListener('click',()=>{if(!state.loading&&state.previousCursors.length)void loadServices({cursor:state.previousCursors.at(-1),previousCursors:state.previousCursors.slice(0,-1)});});
  state.next.addEventListener('click',()=>{if(!state.loading&&state.nextCursor)void loadServices({cursor:state.nextCursor,previousCursors:[...state.previousCursors,state.cursor]});});
 }
 function mount(container,options={}){
  if(!current()){dispose();return;}if(root===container)return;if(root)root.replaceChildren();root=container;onChanged=typeof options.onChanged==='function'?options.onChanged:()=>{};container.replaceChildren();
  accounting=panel(container,'Administratie voor Accountable');accounting.month=field(accounting.bar,'Maand administratie (leeg = alle)','ownerAccountingMonth','month');accounting.details.addEventListener('toggle',()=>{if(current()&&accounting?.details.open&&!accounting.loaded&&!accounting.loading)void loadAccounting();});accounting.refresh.addEventListener('click',()=>void loadAccounting());accounting.month.addEventListener('change',()=>{if(accounting.details.open)void loadAccounting();});
  recovery=panel(container,'Probleemgevallen en klantvragen');recovery.details.addEventListener('toggle',()=>{if(current()&&recovery?.details.open&&!recovery.loaded&&!recovery.loading)void loadRecovery();});recovery.refresh.addEventListener('click',()=>void loadRecovery());
  mountCodes(container);
  mountUsers(container);
  mountServices(container);
  mountCreditCodes(container);
 }
 window.addEventListener('pagehide',onPageHide);document.getElementById('authLogout')?.addEventListener('click',dispose);window.rigOwnerAdministration={mount,dispose};
})();
