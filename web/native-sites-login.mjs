import {enabledSocialProviders} from './social-login.mjs';
import {consentSignIn} from './social-login-ui.mjs';
import {NATIVE_CALLBACK,NATIVE_CODE_TTL,validNativeChallenge} from './native-auth.mjs';
const STATE=/^[A-Za-z0-9_-]{43,128}$/;
const USER=/^u-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const REVIEW_ENDPOINT='https://rig-api.shortcut-computerguy.workers.dev/api/native/auth/play-review';
const escape=value=>String(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;');
const copy = {
 nl: {
  title: "Inloggen in de app",
  reviewTitle: "Google Play-beoordeling",
  reviewHelp: "Gebruik de RIG-reviewgegevens uit Play Console.",
  reviewName: "Gebruikersnaam voor de RIG-beoordeling",
  reviewCode: "Toegangscode voor de RIG-beoordeling",
  reviewSubmit: "Aanmelden voor beoordeling",
  accountReference: "Accountreferentie",
  returnTitle: "Je kunt terug naar RIG",
  returnHelp: "Open de app om verder te gaan met je eigen account.",
  openApp: "Open RIG",
  once: "Deze aanmeldlink is eenmalig en kort geldig.",
  update: "Update de RIG-app",
  updateHelp: "Installeer de nieuwste versie via het kanaal waar je RIG hebt gekregen. Open daarna de app en start de aanmelding opnieuw.",
  failed: "Aanmelden is niet gelukt",
  retryApp: "Ga terug naar de RIG-app en probeer opnieuw.",
  unavailable: "Even niet beschikbaar",
  retryLater: "Probeer het straks opnieuw vanuit de RIG-app.",
  didNotOpen: "RIG is niet geopend",
  linksSettings: "Open Android-instellingen → Apps → RIG → Standaard openen. Zet Ondersteunde links openen aan en schakel de RIG-website in als die in de lijst staat.",
  restartSignin: "Controleer of je de nieuwste versie van RIG hebt. Ga daarna terug naar de app en start de aanmelding opnieuw.",
  checkUnavailable: "RIG kan je aanmelding tijdelijk niet controleren. Probeer het opnieuw.",
  recheck: "Opnieuw controleren",
  signin: "Inloggen in RIG",
  signinHelp: "Gebruik hetzelfde account als op de RIG-website. Je tegoed en video’s gaan mee.",
  withChatGPT: "Inloggen met ChatGPT",
  continueApp: "Verder in de RIG-app",
  consent: "De app krijgt toegang tot jouw RIG-tegoed en video’s. Je bevestigt de prijs voordat je een video maakt.",
  continuePhone: "Doorgaan op je telefoon",
  reviewRejected: "De review-aanmelding is geweigerd",
  reviewRetry: "Begin opnieuw vanuit RIG met de reviewgegevens uit Play Console.",
  tooMany: "Te veel aanmeldpogingen",
  wait: "Wacht even en begin opnieuw vanuit RIG.",
  retry: "Probeer opnieuw vanuit de RIG-app.",
 },
 en: {
  title: "Sign in to the app",
  reviewTitle: "Google Play review",
  reviewHelp: "Use the RIG review credentials provided in Play Console.",
  reviewName: "RIG review username",
  reviewCode: "RIG review access code",
  reviewSubmit: "Sign in for review",
  accountReference: "Account reference",
  returnTitle: "You can return to RIG",
  returnHelp: "Open the app to continue with your account.",
  openApp: "Open RIG",
  once: "This sign-in link works once and expires shortly.",
  update: "Update the RIG app",
  updateHelp: "Install the latest version from the same place you got RIG. Open the app and sign in again.",
  failed: "Sign-in failed",
  retryApp: "Return to the RIG app and try again.",
  unavailable: "Temporarily unavailable",
  retryLater: "Try again later from the RIG app.",
  didNotOpen: "RIG didn’t open",
  linksSettings: "Open Android Settings → Apps → RIG → Open by default. Turn on Open supported links and enable the RIG website if it’s listed.",
  restartSignin: "Check that RIG is up to date, then go back to the app and sign in again.",
  checkUnavailable: "RIG can’t check your sign-in right now. Try again.",
  recheck: "Check again",
  signin: "Sign in to RIG",
  signinHelp: "Use the same account as on the RIG website to access your credit and videos.",
  withChatGPT: "Sign in with ChatGPT",
  continueApp: "Continue in the RIG app",
  consent: "The app will have access to your RIG credit and videos. You confirm the price before making a video.",
  continuePhone: "Continue on your phone",
  reviewRejected: "Review sign-in was not accepted",
  reviewRetry: "Start again from RIG and use the RIG review credentials provided in Play Console.",
  tooMany: "Too many sign-in attempts",
  wait: "Wait a moment, then start again from RIG.",
  retry: "Try again from the RIG app.",
 },
 fr: {
  title: "Connexion à l’application",
  reviewTitle: "Examen Google Play",
  reviewHelp: "Utilisez les identifiants de test RIG fournis dans la Play Console.",
  reviewName: "Nom d’utilisateur de test RIG",
  reviewCode: "Code d’accès de test RIG",
  reviewSubmit: "Se connecter pour l’examen",
  accountReference: "Référence du compte",
  returnTitle: "Vous pouvez revenir dans RIG",
  returnHelp: "Ouvrez l’application pour continuer avec votre compte.",
  openApp: "Ouvrir RIG",
  once: "Ce lien de connexion est à usage unique et expire rapidement.",
  update: "Mettez RIG à jour",
  updateHelp: "Installez la dernière version depuis l’endroit où vous avez obtenu RIG. Ouvrez ensuite l’application et reconnectez-vous.",
  failed: "La connexion a échoué",
  retryApp: "Revenez dans l’application RIG et réessayez.",
  unavailable: "Temporairement indisponible",
  retryLater: "Réessayez plus tard depuis l’application RIG.",
  didNotOpen: "RIG ne s’est pas ouvert",
  linksSettings: "Ouvrez les paramètres Android → Applications → RIG → Ouvrir par défaut. Activez « Ouvrir les liens compatibles » et autorisez le site RIG s’il figure dans la liste.",
  restartSignin: "Vérifiez que RIG est à jour, puis revenez dans l’application et reconnectez-vous.",
  checkUnavailable: "RIG ne peut pas vérifier votre connexion pour le moment. Réessayez.",
  recheck: "Réessayer",
  signin: "Connectez-vous à RIG",
  signinHelp: "Utilisez le même compte que sur le site RIG pour retrouver votre crédit et vos vidéos.",
  withChatGPT: "Se connecter avec ChatGPT",
  continueApp: "Continuer dans l’application RIG",
  consent: "L’application aura accès à votre crédit RIG et à vos vidéos. Vous confirmez le prix avant de créer une vidéo.",
  continuePhone: "Continuer sur votre téléphone",
  reviewRejected: "La connexion de test a été refusée",
  reviewRetry: "Réessayez depuis RIG avec les identifiants de test fournis dans la Play Console.",
  tooMany: "Trop de tentatives de connexion",
  wait: "Patientez un instant, puis réessayez depuis RIG.",
  retry: "Réessayez depuis l’application RIG.",
 },
};
const languages = new Set(Object.keys(copy));
export function preferredLanguage(header) {
 let best = null, weight = 0;
 for (const part of (header || '').slice(0, 1024).split(',')) {
  const match = /^\s*([a-z]{2,3})(?:-[a-z0-9]{1,8})*(?:\s*;\s*q=(0(?:\.[0-9]{0,3})?|1(?:\.0{0,3})?))?\s*$/i.exec(part);
  if (!match) continue;
  const candidate = match[1].toLowerCase(), priority = Number(match[2] ?? 1);
  if (languages.has(candidate) && priority > weight) { best = candidate; weight = priority; }
 }
 return best;
}

// Custom tabs supply the app's language on the first request. A short-lived
// presentation cookie keeps it through redirects and form posts, even if Chrome
// subsequently sends its own language. The tag binds the preference to one flow.
// No session, callback code or raw PKCE state is stored in the preference.
const languageCookie = '__Secure-rig-native-lang';
async function flowLanguage(req, state, initial = false) {
 const wanted = preferredLanguage(req.headers.get('accept-language'));
 if (!STATE.test(state || '')) return {lang:wanted};
 const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(state)));
 const tag = Array.from(digest.slice(0, 16), byte => byte.toString(16).padStart(2,'0')).join('');
 for (const item of (req.headers.get('cookie') || '').split(';')) {
  const [name, value] = item.trim().split('=');
  if (name !== languageCookie) continue;
  const [lang, binding] = (value || '').split('.');
  if (languages.has(lang) && binding === tag) return {lang};
 }
 return {lang:wanted, cookie: initial && wanted
  ? languageCookie+'='+wanted+'.'+tag+'; Path=/native/; Max-Age=900; Secure; HttpOnly; SameSite=Lax'
  : undefined};
}
function page(language,content,status=200,referrerPolicy='no-referrer'){
 const lang=language.lang||'nl';
 return new Response('<!doctype html><html lang="'+lang+'"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="theme-color" content="#111416"><title>RIG — '+copy[lang].title+'</title><style>body{margin:0;background:#111416;color:#f2f5f3;font:18px system-ui,sans-serif;display:grid;min-height:100dvh;place-items:center}main{width:min(420px,calc(100% - 56px));margin:28px}strong{font-size:32px}h1{font-size:27px;line-height:1.2}p{line-height:1.5;color:#c2cbc5}a,button{display:block;box-sizing:border-box;width:100%;padding:16px;border:0;border-radius:14px;background:#a8efb2;color:#111416;font:600 18px system-ui;text-align:center;text-decoration:none;margin-top:24px}small{color:#a0aaa4;font-size:14px}.account-reference{display:block;overflow-wrap:anywhere;user-select:all;font:inherit}.review-signin{margin-top:28px;padding-top:20px;border-top:1px solid #343d37;font-size:16px}.review-signin summary{cursor:pointer;color:#c2cbc5}.review-signin label{display:block;margin-top:16px}.review-signin input:not([type=hidden]){box-sizing:border-box;width:100%;margin-top:8px;padding:12px;border:1px solid #637168;border-radius:10px;background:#19211c;color:#f2f5f3;font:inherit}.review-signin button{background:#26372b;color:#e3f0e5;border:1px solid #637168;font-size:16px}</style></head><body><main><strong>RIG.</strong>'+content+'</main></body></html>',{status,headers:{'content-language':lang,...(language.cookie?{'set-cookie':language.cookie}:{}),'content-type':'text/html; charset=utf-8','cache-control':'private, no-store','referrer-policy':referrerPolicy,'x-content-type-options':'nosniff','x-frame-options':'DENY','content-security-policy':"default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'"}});
}
const APP_LINK_VERSION='app-link-v1';
function validParams(params,extra=[]){const keys=['flow','challenge','state',...extra];return [...params.keys()].length===keys.length&&keys.every(key=>params.getAll(key).length===1)&&params.get('flow')===APP_LINK_VERSION&&validNativeChallenge(params.get('challenge'))&&STATE.test(params.get('state')||'');}
function flowFields(params){return ['flow','challenge','state'].map(key=>'<input type="hidden" name="'+key+'" value="'+escape(params.get(key))+'">').join('');}
function reviewForm(params,lang) {
 const t=copy[lang];
 return '<details class="review-signin" lang="'+lang+'"><summary>'+t.reviewTitle+'</summary><p>'+t.reviewHelp+'</p><form method="post" action="/native/review-authorize">'+flowFields(params)+'<label>'+t.reviewName+'<input name="username" autocomplete="username" autocapitalize="none" spellcheck="false" maxlength="80" required></label><label>'+t.reviewCode+'<input type="password" name="credential" autocomplete="current-password" minlength="43" maxlength="128" pattern="[A-Za-z0-9_-]{43,128}" required></label><button type="submit">'+t.reviewSubmit+'</button></form></details>';
}
async function reviewRequest(fetchImpl,readBytes,body){
 if(typeof fetchImpl!=='function'||typeof readBytes!=='function')throw Error('unavailable');
 const response=await fetchImpl(new Request(REVIEW_ENDPOINT,{method:body===undefined?'GET':'POST',credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',headers:body===undefined?{accept:'application/json'}:{accept:'application/json','content-type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(body===undefined?3000:10000)}));
 if(!response.ok||!/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type')||'')){if(response.body)void response.body.cancel().catch(()=>{});return {status:response.status};}
 const value=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(await readBytes(response.body,2048)));
 return {status:response.status,value};
}
async function reviewReady(fetchImpl,readBytes){try{const {value}=await reviewRequest(fetchImpl,readBytes);return value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).length===1&&value.enabled===true;}catch{return false;}}
function ownAccountReference(ctx,t){return ctx?.session?.mode==='live'&&USER.test(ctx.userId||'')?'<p><small>'+t.accountReference+'</small><code class="account-reference">RIG-'+escape(ctx.userId.slice(2).toUpperCase())+'</code></p>':'';}
function callbackPage(code,state,language) {
 const t=copy[language.lang||'nl'];
 const callback=NATIVE_CALLBACK+'?code='+encodeURIComponent(code)+'&state='+encodeURIComponent(state);
 return page(language,'<h1>'+t.returnTitle+'</h1><p>'+t.returnHelp+'</p><a href="'+escape(callback)+'">'+t.openApp+'</a><p><small>'+t.once+'</small></p>');
}
// Only the hosting platform's context function can provide this authenticated
// account. A browser never supplies user IDs, redirect URLs or token lifetimes.
export async function handleNativeSiteLogin(req,env,{context,readBytes,fetchImpl}={}){
 const url=new URL(req.url);
 let language={lang:preferredLanguage(req.headers.get('accept-language'))};
 const text=()=>copy[language.lang||'nl'];
 const message=(title,help,status)=>page(language,'<h1>'+text()[title]+'</h1><p>'+text()[help]+'</p>',status);
 const error=()=>message('failed','retryApp',400);
 const unavailable=()=>message('unavailable','retryLater',503);
 const updateRequired=()=>message('update','updateHelp',409);
 if(url.pathname===new URL(NATIVE_CALLBACK).pathname){
  if(req.method!=='GET')return error();
  language=await flowLanguage(req,url.searchParams.get('state'));
  const t=text();
  return page(language,'<h1>'+t.didNotOpen+'</h1><p>'+t.linksSettings+'</p><p>'+t.restartSignin+'</p>');
 }
 if(url.pathname==='/native/signin'){
  if(req.method!=='GET')return error();
  if(!url.searchParams.has('flow'))return updateRequired();
  if(!validParams(url.searchParams))return error();
  language=await flowLanguage(req,url.searchParams.get('state'),true);
  const t=text();
  const [readiness,account]=await Promise.allSettled([reviewReady(fetchImpl,readBytes),Promise.resolve().then(()=>context(req,env))]);
  const review=readiness.status==='fulfilled'&&readiness.value,reviewContent=review?reviewForm(url.searchParams,language.lang||'en'):'';
  // A failed account check is not proof of sign-out. Keep this exact app
  // transaction for an explicit retry rather than starting another login.
  if(account.status==='rejected')return page(language,'<h1>'+t.unavailable+'</h1><p>'+t.checkUnavailable+'</p><a href="'+escape(url.pathname+url.search)+'">'+t.recheck+'</a>'+reviewContent,503,review?'same-origin':'no-referrer');
  const ctx=account.value;
  if(!ctx){const signIn=consentSignIn(url.pathname+url.search,enabledSocialProviders(env),language.lang,t.withChatGPT);return page(language,'<h1>'+t.signin+'</h1><p>'+t.signinHelp+'</p><a href="'+escape(signIn.href)+'">'+signIn.label+'</a>'+reviewContent,200,review?'same-origin':'no-referrer');}
  // Chrome turns a navigational form POST Origin into null under no-referrer.
  // same-origin preserves the real Origin here and sends no cross-site Referer.
  // Keep no-referrer on the code-bearing callback page below.
  return page(language,'<h1>'+t.continueApp+'</h1><p>'+t.consent+'</p>'+ownAccountReference(ctx,t)+'<form method="post" action="/native/authorize">'+flowFields(url.searchParams)+'<button type="submit">'+t.continuePhone+'</button></form>'+reviewContent,200,'same-origin');
 }
 const review=url.pathname==='/native/review-authorize';
 if(url.pathname!=='/native/authorize'&&!review)return null;
 if(req.method!=='POST'||url.search||req.headers.get('origin')!==url.origin||!['same-origin','none',null].includes(req.headers.get('sec-fetch-site'))||!/^application\/x-www-form-urlencoded(?:\s*;|$)/i.test(req.headers.get('content-type')||''))return error();
 let params;try{if(Number(req.headers.get('content-length'))>1024)return error();params=new URLSearchParams(new TextDecoder('utf-8',{fatal:true}).decode(await readBytes(req.body,1024)));}catch{return error();}
 if(!params.has('flow'))return updateRequired();
 if(!validParams(params,review?['username','credential']:[]))return error();
 language=await flowLanguage(req,params.get('state'));
 if(review){
  const username=params.get('username'),credential=params.get('credential');
  if(!/^[A-Za-z0-9._-]{3,80}$/.test(username)||!/^[A-Za-z0-9_-]{43,128}$/.test(credential))return error();
  try{
   const {status,value}=await reviewRequest(fetchImpl,readBytes,{username,credential,challenge:params.get('challenge')});
   if(status===401)return message('reviewRejected','reviewRetry',401);
   if(status===429)return message('tooMany','wait',429);
   const now=Date.now();
   if(!value||Object.keys(value).length!==2||!validNativeChallenge(value.code)||!Number.isSafeInteger(value.expiresAt)||value.expiresAt<=now||value.expiresAt>now+NATIVE_CODE_TTL+30000)return unavailable();
   return callbackPage(value.code,params.get('state'),language);
  }catch{return unavailable();}
 }
 try{
  const ctx=await context(req,env);if(!ctx||ctx.session.mode!=='live')return error();
  const response=await ctx.request('/api/internal/native-auth/authorize',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({challenge:params.get('challenge')})});
  if(!response.ok)return message('failed','retry',response.status===429?429:503);
  const value=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(await readBytes(response.body,2048)));
  if(!validNativeChallenge(value.code))return error();
  return callbackPage(value.code,params.get('state'),language);
 }catch{return unavailable();}
}
