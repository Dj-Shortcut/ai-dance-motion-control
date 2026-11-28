import {enabledSocialProviders,socialSignInPage} from './social-login.mjs';
// Consent page for linking an assistant (Claude) to an existing RIG account.
// It runs only on the Sites host, where the platform authenticates the account.
// A browser never supplies a user ID, scope or token lifetime, and a code can
// only be returned to an allow-listed redirect of the registered client.
import {connectorClientRedirect,connectorRedirectKind,validConnectorChallenge,CONNECTOR_CODE_TTL} from './connector-oauth.mjs';
const USER=/^u-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const FIELDS=['client_id','redirect_uri','code_challenge','state'];
const escape=value=>String(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;');
const copy={
 nl:{
  title:'Koppelen met Claude',signin:'Meld je aan bij RIG',signinHelp:'Gebruik het account waarmee je RIG al gebruikt. Daarna kies je of je Claude toegang geeft.',withChatGPT:'Inloggen met ChatGPT',
  heading:'RIG koppelen met Claude',can:'Claude kan je RIG-tegoed bekijken, zien wat RIG voor je kan maken en de status van je eigen video’s opvragen.',cannot:'Claude kan niets kopen, geen prijs bevestigen en geen video starten. Dat doe je zelf in RIG Studio.',
  hosted:'Na je keuze ga je terug naar Claude op {host}.',local:'Na je keuze ga je terug naar een programma op deze computer ({host}). Ga alleen door als je dit zelf vanuit Claude Code hebt gestart.',
  allow:'Toegang geven',cancel:'Annuleren',accountReference:'Accountreferentie',
  doneTitle:'Je gaat terug naar Claude',doneHelp:'Gebeurt er niets? Kies dan hieronder.',back:'Terug naar Claude',once:'Deze koppeling is eenmalig en kort geldig.',
  failed:'Koppelen is niet gelukt',retry:'Start de koppeling opnieuw vanuit Claude.',unavailable:'Even niet beschikbaar',retryLater:'Probeer het straks opnieuw vanuit Claude.',tooMany:'Te veel pogingen',wait:'Wacht even en probeer het daarna opnieuw vanuit Claude.',notFound:'Deze pagina is niet beschikbaar',
 },
 en:{
  title:'Connect to Claude',signin:'Sign in to RIG',signinHelp:'Use the account you already use for RIG. You then choose whether to give Claude access.',withChatGPT:'Sign in with ChatGPT',
  heading:'Connect RIG to Claude',can:'Claude can view your RIG credit, see what RIG can make for you and check the status of your own videos.',cannot:'Claude cannot buy anything, confirm a price or start a video. You do that yourself in RIG Studio.',
  hosted:'After you choose, you return to Claude on {host}.',local:'After you choose, you return to a program on this computer ({host}). Only continue if you started this yourself from Claude Code.',
  allow:'Give access',cancel:'Cancel',accountReference:'Account reference',
  doneTitle:'Returning you to Claude',doneHelp:'Nothing happening? Choose below.',back:'Back to Claude',once:'This link works once and expires shortly.',
  failed:'Connecting did not work',retry:'Start connecting again from Claude.',unavailable:'Unavailable for a moment',retryLater:'Try again later from Claude.',tooMany:'Too many attempts',wait:'Wait a moment, then try again from Claude.',notFound:'This page is not available',
 },
 fr:{
  title:'Connecter à Claude',signin:'Connectez-vous à RIG',signinHelp:'Utilisez le compte que vous utilisez déjà pour RIG. Vous choisissez ensuite de donner accès à Claude.',withChatGPT:'Se connecter avec ChatGPT',
  heading:'Connecter RIG à Claude',can:'Claude peut consulter votre crédit RIG, voir ce que RIG peut créer pour vous et suivre l’état de vos propres vidéos.',cannot:'Claude ne peut rien acheter, ni confirmer un prix, ni lancer une vidéo. Vous le faites vous-même dans RIG Studio.',
  hosted:'Après votre choix, vous revenez à Claude sur {host}.',local:'Après votre choix, vous revenez à un programme sur cet ordinateur ({host}). Continuez uniquement si vous avez lancé cette connexion vous-même depuis Claude Code.',
  allow:'Donner l’accès',cancel:'Annuler',accountReference:'Référence du compte',
  doneTitle:'Retour vers Claude',doneHelp:'Rien ne se passe ? Choisissez ci-dessous.',back:'Retour à Claude',once:'Ce lien est à usage unique et expire rapidement.',
  failed:'La connexion a échoué',retry:'Relancez la connexion depuis Claude.',unavailable:'Indisponible pour le moment',retryLater:'Réessayez plus tard depuis Claude.',tooMany:'Trop de tentatives',wait:'Patientez un instant, puis réessayez depuis Claude.',notFound:'Cette page n’est pas disponible',
 },
};
function preferredLanguage(header){
 let best='nl',weight=0;
 for(const part of (header||'').slice(0,1024).split(',')){
  const match=/^\s*([a-z]{2,3})(?:-[a-z0-9]{1,8})*(?:\s*;\s*q=(0(?:\.[0-9]{0,3})?|1(?:\.0{0,3})?))?\s*$/i.exec(part);if(!match)continue;
  const candidate=match[1].toLowerCase(),priority=Number(match[2]??1);
  if(Object.hasOwn(copy,candidate)&&priority>weight){best=candidate;weight=priority;}
 }
 return best;
}
function page(lang,content,{status=200,referrerPolicy='no-referrer',head=''}={}){
 return new Response('<!doctype html><html lang="'+lang+'"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="theme-color" content="#111416">'+head+'<title>RIG — '+copy[lang].title+'</title><style>body{margin:0;background:#111416;color:#f2f5f3;font:18px system-ui,sans-serif;display:grid;min-height:100dvh;place-items:center}main{width:min(420px,calc(100% - 56px));margin:28px}strong{font-size:32px}h1{font-size:27px;line-height:1.2}p{line-height:1.5;color:#c2cbc5}a.primary,button{display:block;box-sizing:border-box;width:100%;padding:16px;border:0;border-radius:14px;background:#a8efb2;color:#111416;font:600 18px system-ui;text-align:center;text-decoration:none;margin-top:24px;cursor:pointer}a.secondary{display:block;margin-top:18px;text-align:center;color:#c2cbc5}small{color:#a0aaa4;font-size:14px}h2{font-size:20px;margin-top:28px}ol,ul{padding-left:22px;line-height:1.5;color:#c2cbc5}li{margin:10px 0}b{color:#f2f5f3}.server-url{margin-top:8px;padding:10px 12px;border:1px solid #2b3834;border-radius:10px;background:#19201f;color:#a8efb2;font:15px ui-monospace,monospace}.account-reference{display:block;overflow-wrap:anywhere;user-select:all;font:inherit}.warning{color:#f3d58a}</style></head><body><main><strong>RIG</strong>'+content+'</main></body></html>',
  {status,headers:{'content-type':'text/html; charset=utf-8','cache-control':'private, no-store','x-content-type-options':'nosniff','referrer-policy':referrerPolicy,'content-security-policy':"default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'"}});
}
// Manual add-by-URL instructions. Shown only while the switch is on; it is the
// test flow until a directory listing provides a one-click install link.
const guide={
 nl:{title:'Koppel RIG met Claude',lead:'Volg je eigen video’s en bereid een videobrief voor vanuit Claude. Je kiest je bestanden, ziet de prijs en start je video nog altijd zelf in RIG.',test:'Testversie: je voegt RIG zelf toe met het adres hieronder.',
  steps:['Open Claude en ga naar <b>Customize</b> → <b>Connectors</b>.','Kies <b>Add custom connector</b> en plak dit adres als server-URL:','Kies <b>Add</b> en daarna <b>Connect</b>.','Meld je aan met het account waarmee je RIG gebruikt en kies <b>Toegang geven</b>.'],
  try:'Probeer daarna in Claude',examples:['Wat is de status van mijn laatste RIG-video?','Help me een videobrief voorbereiden voor RIG.'],limits:'Claude kan je tegoed en de status van je eigen video’s bekijken. Claude kan niets kopen, geen prijs bevestigen en geen video starten.',open:'RIG openen'},
 en:{title:'Connect RIG to Claude',lead:'Follow your own videos and prepare a video brief from Claude. You still choose your files, see the price and start your video yourself in RIG.',test:'Test version: you add RIG yourself with the address below.',
  steps:['Open Claude and go to <b>Customize</b> → <b>Connectors</b>.','Choose <b>Add custom connector</b> and paste this address as the server URL:','Choose <b>Add</b>, then <b>Connect</b>.','Sign in with the account you use for RIG and choose <b>Give access</b>.'],
  try:'Then try in Claude',examples:['What is the status of my latest RIG video?','Help me prepare a video brief for RIG.'],limits:'Claude can view your credit and the status of your own videos. Claude cannot buy anything, confirm a price or start a video.',open:'Open RIG'},
 fr:{title:'Connecter RIG à Claude',lead:'Suivez vos propres vidéos et préparez un brief vidéo depuis Claude. Vous choisissez toujours vos fichiers, voyez le prix et lancez votre vidéo vous-même dans RIG.',test:'Version de test : vous ajoutez RIG vous-même avec l’adresse ci-dessous.',
  steps:['Ouvrez Claude et allez dans <b>Customize</b> → <b>Connectors</b>.','Choisissez <b>Add custom connector</b> et collez cette adresse comme URL du serveur :','Choisissez <b>Add</b>, puis <b>Connect</b>.','Connectez-vous avec le compte que vous utilisez pour RIG et choisissez <b>Donner l’accès</b>.'],
  try:'Essayez ensuite dans Claude',examples:['Quel est l’état de ma dernière vidéo RIG ?','Aide-moi à préparer un brief vidéo pour RIG.'],limits:'Claude peut consulter votre crédit et l’état de vos propres vidéos. Claude ne peut rien acheter, ni confirmer un prix, ni lancer une vidéo.',open:'Ouvrir RIG'},
};
function guidePage(lang,bridgeOrigin){
 const g=guide[lang],address=escape(bridgeOrigin+'/mcp');
 const steps=g.steps.map((step,index)=>'<li>'+step+(index===1?'<code class="account-reference server-url">'+address+'</code>':'')+'</li>').join('');
 return page(lang,'<h1>'+g.title+'</h1><p>'+g.lead+'</p><p><small>'+g.test+'</small></p><ol>'+steps+'</ol><h2>'+g.try+'</h2><ul>'+g.examples.map(example=>'<li>'+example+'</li>').join('')+'</ul><p><small>'+g.limits+'</small></p><a class="primary" href="/">'+g.open+'</a>');
}
// Returns the validated transaction, or null. Unknown parameters are ignored;
// a repeated or malformed known parameter rejects the whole request.
export function connectorAuthorizationRequest(params,{bridgeOrigin,requireResponseType=true}={}){
 for(const key of [...FIELDS,'response_type','code_challenge_method','scope','resource'])if(params.getAll(key).length>1)return null;
 if(requireResponseType&&(params.get('response_type')!=='code'||params.get('code_challenge_method')!=='S256'))return null;
 const clientId=params.get('client_id'),redirectUri=params.get('redirect_uri'),challenge=params.get('code_challenge'),state=params.get('state')??'';
 if(typeof clientId!=='string'||!connectorClientRedirect(clientId,redirectUri)||!validConnectorChallenge(challenge)||state.length>512||/[\u0000-\u001f\u007f]/.test(state))return null;
 const scope=params.get('scope');if(scope!==null&&(scope.length>200||!/^[\x21\x23-\x5b\x5d-\x7e ]*$/.test(scope)))return null;
 const resource=params.get('resource');if(resource!==null&&resource!==bridgeOrigin+'/mcp')return null;
 return {clientId,redirectUri,challenge,state};
}
function returnUrl(tx,values){const url=new URL(tx.redirectUri);for(const [key,value]of Object.entries(values))url.searchParams.set(key,value);if(tx.state)url.searchParams.set('state',tx.state);return url.href;}
const fields=tx=>Object.entries({client_id:tx.clientId,redirect_uri:tx.redirectUri,code_challenge:tx.challenge,state:tx.state}).map(([key,value])=>'<input type="hidden" name="'+key+'" value="'+escape(value)+'">').join('');

export async function handleConnectorSiteLogin(req,env,{context,readBytes}={}){
 const url=new URL(req.url),lang=preferredLanguage(req.headers.get('accept-language')),t=copy[lang];
 const message=(title,help,status)=>page(lang,'<h1>'+t[title]+'</h1><p>'+t[help]+'</p>',{status});
 if(!['/connect/authorize','/connect/approve','/connect/claude'].includes(url.pathname))return null;
 // Off unless the operator enabled it for the live realm on this Site.
 if(env.RIG_CONNECTOR_ENABLED!=='yes'||env.RIG_PRODUCTION_PAYMENTS_ENABLED!=='yes')return message('notFound','retryLater',404);
 const bridgeOrigin=env.RIG_PRODUCTION_BRIDGE_ORIGIN;
 if(url.pathname==='/connect/claude'){
  const chosen=url.search===''?lang:/^\?lang=(nl|en|fr)$/.exec(url.search)?.[1];
  if(req.method!=='GET'||!chosen||typeof bridgeOrigin!=='string')return message('notFound','retryLater',404);
  return guidePage(chosen,bridgeOrigin);
 }
 if(url.pathname==='/connect/authorize'){
  if(req.method!=='GET')return message('failed','retry',400);
  const tx=connectorAuthorizationRequest(url.searchParams,{bridgeOrigin});
  // No redirect on an invalid client or redirect: the error stays on RIG.
  if(!tx)return message('failed','retry',400);
  let ctx;try{ctx=await context(req,env);}catch{return message('unavailable','retryLater',503);}
  if(!ctx){
   const back=url.pathname+url.search,providers=enabledSocialProviders(env);
   if(providers.length)return socialSignInPage(lang,providers,back,{title:t.heading,intro:t.signinHelp});
   const hosted='/signin-with-chatgpt?return_to='+encodeURIComponent(back);
   return page(lang,'<h1>'+t.signin+'</h1><p>'+t.signinHelp+'</p><a class="primary" href="'+escape(hosted)+'">'+t.withChatGPT+'</a>');
  }
  if(ctx.session?.mode!=='live')return message('unavailable','retryLater',503);
  const kind=connectorRedirectKind(tx.redirectUri),host=new URL(tx.redirectUri).host;
  const reference=USER.test(ctx.userId||'')?'<p><small>'+t.accountReference+'</small><code class="account-reference">RIG-'+escape(ctx.userId.slice(2).toUpperCase())+'</code></p>':'';
  // same-origin keeps the real Origin on the consent POST (see native login).
  return page(lang,'<h1>'+t.heading+'</h1><p>'+t.can+'</p><p>'+t.cannot+'</p>'+reference+'<p class="'+(kind==='local'?'warning':'')+'">'+t[kind].replace('{host}',escape(host))+'</p><form method="post" action="/connect/approve">'+fields(tx)+'<button type="submit">'+t.allow+'</button></form><a class="secondary" href="'+escape(returnUrl(tx,{error:'access_denied'}))+'">'+t.cancel+'</a>',{referrerPolicy:'same-origin'});
 }
 if(req.method!=='POST'||url.search||req.headers.get('origin')!==url.origin||!['same-origin','none',null].includes(req.headers.get('sec-fetch-site'))||!/^application\/x-www-form-urlencoded(?:\s*;|$)/i.test(req.headers.get('content-type')||''))return message('failed','retry',400);
 let params;try{if(Number(req.headers.get('content-length'))>4096)return message('failed','retry',400);params=new URLSearchParams(new TextDecoder('utf-8',{fatal:true}).decode(await readBytes(req.body,4096)));}catch{return message('failed','retry',400);}
 if([...params.keys()].some(key=>!FIELDS.includes(key)))return message('failed','retry',400);
 const tx=connectorAuthorizationRequest(params,{bridgeOrigin,requireResponseType:false});if(!tx)return message('failed','retry',400);
 try{
  const ctx=await context(req,env);if(!ctx||ctx.session?.mode!=='live')return message('failed','retry',400);
  const response=await ctx.request('/api/internal/connector-auth/authorize',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({challenge:tx.challenge,clientId:tx.clientId,redirectUri:tx.redirectUri})});
  if(!response.ok){if(response.body)void response.body.cancel().catch(()=>{});return response.status===429?message('tooMany','wait',429):message('failed','retry',503);}
  const value=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(await readBytes(response.body,2048))),now=Date.now();
  if(!validConnectorChallenge(value?.code)||!Number.isSafeInteger(value.expiresAt)||value.expiresAt<=now||value.expiresAt>now+CONNECTOR_CODE_TTL+30000)return message('unavailable','retryLater',503);
  const target=escape(returnUrl(tx,{code:value.code}));
  return page(lang,'<h1>'+t.doneTitle+'</h1><p>'+t.doneHelp+'</p><a class="primary" href="'+target+'">'+t.back+'</a><p><small>'+t.once+'</small></p>',{head:'<meta http-equiv="refresh" content="0;url='+target+'">'});
 }catch{return message('unavailable','retryLater',503);}
}
