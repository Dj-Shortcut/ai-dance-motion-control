import {NATIVE_CALLBACK,NATIVE_CODE_TTL,validNativeChallenge} from './native-auth.mjs';
const STATE=/^[A-Za-z0-9_-]{43,128}$/;
const USER=/^u-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const REVIEW_ENDPOINT='https://rig-api.shortcut-computerguy.workers.dev/api/native/auth/play-review';
const escape=value=>String(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;');
function page(content,status=200,referrerPolicy='no-referrer'){
 return new Response('<!doctype html><html lang="nl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="theme-color" content="#111416"><title>RIG — Inloggen in de app</title><style>body{margin:0;background:#111416;color:#f2f5f3;font:18px system-ui,sans-serif;display:grid;min-height:100dvh;place-items:center}main{width:min(420px,calc(100% - 56px));margin:28px}strong{font-size:32px}h1{font-size:27px;line-height:1.2}p{line-height:1.5;color:#c2cbc5}a,button{display:block;box-sizing:border-box;width:100%;padding:16px;border:0;border-radius:14px;background:#a8efb2;color:#111416;font:600 18px system-ui;text-align:center;text-decoration:none;margin-top:24px}small{color:#a0aaa4;font-size:14px}.account-reference{display:block;overflow-wrap:anywhere;user-select:all;font:inherit}.review-signin{margin-top:28px;padding-top:20px;border-top:1px solid #343d37;font-size:16px}.review-signin summary{cursor:pointer;color:#c2cbc5}.review-signin label{display:block;margin-top:16px}.review-signin input:not([type=hidden]){box-sizing:border-box;width:100%;margin-top:8px;padding:12px;border:1px solid #637168;border-radius:10px;background:#19211c;color:#f2f5f3;font:inherit}.review-signin button{background:#26372b;color:#e3f0e5;border:1px solid #637168;font-size:16px}</style></head><body><main><strong>RIG.</strong>'+content+'</main></body></html>',{status,headers:{'content-type':'text/html; charset=utf-8','cache-control':'private, no-store','referrer-policy':referrerPolicy,'x-content-type-options':'nosniff','x-frame-options':'DENY','content-security-policy':"default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'"}});
}
const APP_LINK_VERSION='app-link-v1';
function validParams(params,extra=[]){const keys=['flow','challenge','state',...extra];return [...params.keys()].length===keys.length&&keys.every(key=>params.getAll(key).length===1)&&params.get('flow')===APP_LINK_VERSION&&validNativeChallenge(params.get('challenge'))&&STATE.test(params.get('state')||'');}
function flowFields(params){return ['flow','challenge','state'].map(key=>'<input type="hidden" name="'+key+'" value="'+escape(params.get(key))+'">').join('');}
function reviewForm(params){return '<details class="review-signin" lang="en"><summary>Google Play review</summary><p>Use the RIG review credentials provided in Play Console.</p><form method="post" action="/native/review-authorize">'+flowFields(params)+'<label>RIG review username<input name="username" autocomplete="username" autocapitalize="none" spellcheck="false" maxlength="80" required></label><label>RIG review access code<input type="password" name="credential" autocomplete="current-password" minlength="43" maxlength="128" pattern="[A-Za-z0-9_-]{43,128}" required></label><button type="submit">Sign in for review</button></form></details>';}
async function reviewRequest(fetchImpl,readBytes,body){
 if(typeof fetchImpl!=='function'||typeof readBytes!=='function')throw Error('unavailable');
 const response=await fetchImpl(new Request(REVIEW_ENDPOINT,{method:body===undefined?'GET':'POST',credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',headers:body===undefined?{accept:'application/json'}:{accept:'application/json','content-type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(body===undefined?3000:10000)}));
 if(!response.ok||!/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type')||'')){if(response.body)void response.body.cancel().catch(()=>{});return {status:response.status};}
 const value=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(await readBytes(response.body,2048)));
 return {status:response.status,value};
}
async function reviewReady(fetchImpl,readBytes){try{const {value}=await reviewRequest(fetchImpl,readBytes);return value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).length===1&&value.enabled===true;}catch{return false;}}
function ownAccountReference(ctx){return ctx?.session?.mode==='live'&&USER.test(ctx.userId||'')?'<p><small>Accountreferentie</small><code class="account-reference">RIG-'+escape(ctx.userId.slice(2).toUpperCase())+'</code></p>':'';}
function callbackPage(code,state){const callback=NATIVE_CALLBACK+'?code='+encodeURIComponent(code)+'&state='+encodeURIComponent(state);return page('<h1>Je kunt terug naar RIG</h1><p>Open de app om verder te gaan met je eigen account.</p><a href="'+escape(callback)+'">Open RIG</a><p><small>Deze aanmeldlink is eenmalig en kort geldig.</small></p>');}
const updateRequired=()=>page('<h1>Update de RIG-app</h1><p>Installeer de nieuwste versie via het kanaal waar je RIG hebt gekregen. Open daarna de app en start de aanmelding opnieuw.</p>',409);
const error=()=>page('<h1>Aanmelden is niet gelukt</h1><p>Ga terug naar de RIG-app en probeer opnieuw.</p>',400);
const unavailable=()=>page('<h1>Even niet beschikbaar</h1><p>Probeer het straks opnieuw vanuit de RIG-app.</p>',503);

// Only the hosting platform's context function can provide this authenticated
// account. A browser never supplies user IDs, redirect URLs or token lifetimes.
export async function handleNativeSiteLogin(req,env,{context,readBytes,fetchImpl}={}){
 const url=new URL(req.url);
 if(url.pathname===new URL(NATIVE_CALLBACK).pathname){
  if(req.method!=='GET')return error();
  return page('<h1>RIG is niet geopend</h1><p>Open Android-instellingen → Apps → RIG → Standaard openen. Zet Ondersteunde links openen aan en schakel de RIG-website in als die in de lijst staat.</p><p>Controleer of je de nieuwste versie van RIG hebt. Ga daarna terug naar de app en start de aanmelding opnieuw.</p>');
 }
 if(url.pathname==='/native/signin'){
  if(req.method!=='GET')return error();
  if(!url.searchParams.has('flow'))return updateRequired();
  if(!validParams(url.searchParams))return error();
  const [readiness,account]=await Promise.allSettled([reviewReady(fetchImpl,readBytes),Promise.resolve().then(()=>context(req,env))]);
  const review=readiness.status==='fulfilled'&&readiness.value,reviewContent=review?reviewForm(url.searchParams):'';
  // A failed account check is not proof of sign-out. Keep this exact app
  // transaction for an explicit retry rather than starting another login.
  if(account.status==='rejected')return page('<h1>Even niet beschikbaar</h1><p>RIG kan je aanmelding tijdelijk niet controleren. Probeer het opnieuw.</p><a href="'+escape(url.pathname+url.search)+'">Opnieuw controleren</a>'+reviewContent,503,review?'same-origin':'no-referrer');
  const ctx=account.value;
  if(!ctx){const back=url.pathname+url.search;return page('<h1>Inloggen in RIG</h1><p>Gebruik hetzelfde account als op de RIG-website. Je tegoed en video’s gaan mee.</p><a href="'+escape('/signin-with-chatgpt?return_to='+encodeURIComponent(back))+'">Inloggen met ChatGPT</a>'+reviewContent,200,review?'same-origin':'no-referrer');}
  // Chrome turns a navigational form POST Origin into null under no-referrer.
  // same-origin preserves the real Origin here and sends no cross-site Referer.
  // Keep no-referrer on the code-bearing callback page below.
  return page('<h1>Verder in de RIG-app</h1><p>De app krijgt toegang tot jouw RIG-tegoed en video’s. Je bevestigt de prijs voordat je een video maakt.</p>'+ownAccountReference(ctx)+'<form method="post" action="/native/authorize">'+flowFields(url.searchParams)+'<button type="submit">Doorgaan op je telefoon</button></form>'+reviewContent,200,'same-origin');
 }
 const review=url.pathname==='/native/review-authorize';
 if(url.pathname!=='/native/authorize'&&!review)return null;
 if(req.method!=='POST'||url.search||req.headers.get('origin')!==url.origin||!['same-origin','none',null].includes(req.headers.get('sec-fetch-site'))||!/^application\/x-www-form-urlencoded(?:\s*;|$)/i.test(req.headers.get('content-type')||''))return error();
 let params;try{if(Number(req.headers.get('content-length'))>1024)return error();params=new URLSearchParams(new TextDecoder('utf-8',{fatal:true}).decode(await readBytes(req.body,1024)));}catch{return error();}
 if(!params.has('flow'))return updateRequired();
 if(!validParams(params,review?['username','credential']:[]))return error();
 if(review){
  const username=params.get('username'),credential=params.get('credential');
  if(!/^[A-Za-z0-9._-]{3,80}$/.test(username)||!/^[A-Za-z0-9_-]{43,128}$/.test(credential))return error();
  try{
   const {status,value}=await reviewRequest(fetchImpl,readBytes,{username,credential,challenge:params.get('challenge')});
   if(status===401)return page('<h1>Review sign-in was not accepted</h1><p>Start again from RIG and use the RIG review credentials provided in Play Console.</p>',401);
   if(status===429)return page('<h1>Too many sign-in attempts</h1><p>Wait a moment, then start again from RIG.</p>',429);
   const now=Date.now();
   if(!value||Object.keys(value).length!==2||!validNativeChallenge(value.code)||!Number.isSafeInteger(value.expiresAt)||value.expiresAt<=now||value.expiresAt>now+NATIVE_CODE_TTL+30000)return unavailable();
   return callbackPage(value.code,params.get('state'));
  }catch{return unavailable();}
 }
 try{
  const ctx=await context(req,env);if(!ctx||ctx.session.mode!=='live')return error();
  const response=await ctx.request('/api/internal/native-auth/authorize',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({challenge:params.get('challenge')})});
  if(!response.ok)return page('<h1>Aanmelden is niet gelukt</h1><p>Probeer opnieuw vanuit de RIG-app.</p>',response.status===429?429:503);
  const value=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(await readBytes(response.body,2048)));
  if(!validNativeChallenge(value.code))return error();
  return callbackPage(value.code,params.get('state'));
 }catch{return unavailable();}
}
