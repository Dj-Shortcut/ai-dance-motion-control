import {socialLoginCopy} from './social-login-ui.mjs';
import {CONNECTOR_CLIENTS,connectorAuthorizationRequest} from './connector-oauth.mjs';
import {connectorPolicy,socialPolicy} from './social-policy.mjs';
import {sitesProtocolConfig} from './sites-bridge-protocol.mjs';
import {socialProviders, socialAuthorizeUrl, socialExchange} from './social-providers.mjs';
import {clearSocialSessionCookie, clearSocialTransactionCookie, makeSocialSessionCookie, makeSocialTransactionCookie,
  randomSocialToken, readSocialSessionCookie, readSocialTransactionCookie, socialCookieReady} from './social-transaction.mjs';

const text = {
  nl:{pilotLinked:'Google is gekoppeld. Meld je hieronder af en meld je binnen vijf minuten op dit apparaat opnieuw aan met Google.',choose:'Kies hoe je wilt inloggen',methods:'Aanmeldmethoden',signin:'Inloggen met',link:'Koppel',logout:'Afmelden bij RIG',back:'Terug naar RIG',
    confirm:'Bevestig met je apparaat',explain:'Voeg deze aanmeldmethode toe aan je huidige RIG-account.',device:'Gebruik de passkey van je huidige RIG-account. Heb je er nog geen? Stel die in als je in RIG Studio de videoprijs bekijkt. Je video start pas als je die bevestigt.',
    unavailable:'Aanmelden is tijdelijk niet beschikbaar. Probeer straks opnieuw.',retry:'Aanmelden is niet gelukt. Begin opnieuw vanuit RIG.',signed:'Je bent al aangemeld. Je kunt een andere aanmeldmethode toevoegen bij Aanmeldmethoden.'},
  en:{pilotLinked:'Google is linked. Sign out below, then sign in with Google on this device within five minutes.',choose:'Choose how to sign in',methods:'Sign-in methods',signin:'Sign in with',link:'Link',logout:'Sign out of RIG',back:'Back to RIG',
    confirm:'Confirm with your device',explain:'Add this sign-in method to your current RIG account.',device:'Use the passkey for your current RIG account. If you need one, set it up when reviewing a video price in RIG Studio. Your video starts only when you confirm it.',
    unavailable:'Sign-in is temporarily unavailable. Try again later.',retry:'Sign-in did not finish. Start again from RIG.',signed:'You are already signed in. You can add another sign-in method under Sign-in methods.'},
  fr:{pilotLinked:'Google est associé. Déconnectez-vous ci-dessous, puis reconnectez-vous avec Google sur cet appareil dans les cinq minutes.',choose:'Choisissez comment vous connecter',methods:'Modes de connexion',signin:'Se connecter avec',link:'Associer',logout:'Se déconnecter de RIG',back:'Retour à RIG',
    confirm:'Confirmer avec votre appareil',explain:'Ajoutez ce mode de connexion à votre compte RIG actuel.',device:'Utilisez la clé d’accès de votre compte RIG actuel. Si vous n’en avez pas, configurez-la en consultant le prix d’une vidéo dans RIG Studio. La création de la vidéo commence uniquement après votre confirmation.',
    unavailable:'La connexion est temporairement indisponible. Réessayez plus tard.',retry:'La connexion a échoué. Recommencez depuis RIG.',signed:'Vous êtes déjà connecté. Vous pouvez ajouter un autre mode de connexion sous Modes de connexion.'},
};
const firstDeviceText = {
  nl:{confirm:'Gebruik de passkey van je RIG-account. Heb je er nog geen?',title:'Passkey instellen',help:'Bevestig op dit apparaat met je vingerafdruk, gezicht of schermcode. Daarna kun je Google aan je bestaande RIG-account koppelen.',label:'Mijn RIG-passkey',failed:'Instellen is niet gelukt. Probeer opnieuw.',locked:'Voor dit account is al een passkey geregistreerd. Open de aanmeldmethoden of neem contact op met RIG.',back:'Aanmeldmethoden'},
  en:{confirm:'Use the passkey for your RIG account. Need to create one?',title:'Set up a passkey',help:'Use your fingerprint, face, or screen lock on this device. Then you can link Google to your existing RIG account.',label:'My RIG passkey',failed:'Setup did not finish. Try again.',locked:'A passkey has already been registered for this account. Open sign-in methods or contact RIG.',back:'Sign-in methods'},
  fr:{confirm:'Utilisez la clé d’accès de votre compte RIG. Vous n’en avez pas encore ?',title:'Créer une clé d’accès',help:'Confirmez avec votre empreinte, votre visage ou le code de cet appareil. Vous pourrez ensuite associer Google à votre compte RIG existant.',label:'Ma clé d’accès RIG',failed:'La configuration a échoué. Réessayez.',locked:'Une clé d’accès a déjà été enregistrée pour ce compte. Ouvrez les modes de connexion ou contactez RIG.',back:'Modes de connexion'}
};
const labels = {google:'Google',apple:'Apple'};
const hashPattern = /^[a-f0-9]{64}$/;
const userPattern = /^u-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const productionSite = 'https://rig-motion-studio.shortcutcomputerguy.chatgpt.site';
const productionProject = 'appgprj_6aeec13b50448191b88da670dac8aa98';
const productionBridge = 'https://rig-api.shortcut-computerguy.workers.dev';
const commonHeaders = {'cache-control':'no-store','x-content-type-options':'nosniff','referrer-policy':'no-referrer',
  'content-security-policy':"default-src 'none'; script-src 'self'; connect-src 'self'; style-src 'unsafe-inline'; form-action 'self' https://accounts.google.com https://appleid.apple.com; frame-ancestors 'none'; base-uri 'none'"};
const htmlEscape = value => value.replaceAll('&','&amp;').replaceAll('"','&quot;').replaceAll("'",'&#39;').replaceAll('<','&lt;').replaceAll('>','&gt;');

export function enabledSocialProviders(env,{allowPilot=false}={}) {
  const policy=socialPolicy(env);
  if ((policy.mode!=='public' && !(allowPilot && policy.mode==='pilot')) || env.RIG_PRODUCTION_PAYMENTS_ENABLED !== 'yes' ||
      env.RIG_SITES_PRODUCER_ORIGIN !== productionSite || env.RIG_SITES_PROJECT_ID !== productionProject ||
      env.RIG_PRODUCTION_BRIDGE_ORIGIN !== productionBridge || !socialCookieReady(env) ||
      !sitesProtocolConfig({...env,RIG_SITES_BRIDGE_ORIGIN:env.RIG_PRODUCTION_BRIDGE_ORIGIN,RIG_SITES_BRIDGE_KEY:env.RIG_PRODUCTION_SITES_BRIDGE_KEY})) return [];
  return socialProviders(env).filter(provider=>policy.mode==='public' || provider==='google');
}

async function hasPilotTicket(req,env,pilotUserId) {
  if (!pilotUserId || new URL(req.url).origin!==productionSite) return false;
  const ticket=await readSocialTransactionCookie(env,productionSite,req.headers.get('cookie'),'pilot');
  return ticket?.userId===pilotUserId;
}

export async function connectorSignInProviders(req,env,tx) {
  const {pilotUserId}=socialPolicy(env);
  const allowPilot=tx.clientId===CONNECTOR_CLIENTS.hosted && await hasPilotTicket(req,env,pilotUserId);
  return enabledSocialProviders(env,{allowPilot});
}

function pilotSignInReturn(back,env) {
  if (back==='/') return true;
  if (connectorPolicy(env).mode!=='pilot' || !validReturn(back,productionSite)) return false;
  const url=new URL(back,productionSite);
  if (url.pathname!=='/connect/authorize') return false;
  const tx=connectorAuthorizationRequest(url.searchParams,{bridgeOrigin:env.RIG_PRODUCTION_BRIDGE_ORIGIN});
  return tx?.clientId===CONNECTOR_CLIENTS.hosted;
}

function language(header) {
  const candidates = (header ?? '').slice(0,512).split(',').map(part => {
    const match = /^\s*(nl|en|fr)(?:-[a-z0-9]+)*(?:\s*;\s*q=(0(?:\.\d{1,3})?|1(?:\.0{1,3})?))?\s*$/i.exec(part);
    return match && {lang:match[1].toLowerCase(), weight:Number(match[2] ?? 1)};
  }).filter(item => item && item.weight > 0);
  return candidates.sort((a,b) => b.weight-a.weight)[0]?.lang ?? 'nl';
}

function page(lang,title,body,status=200) {
  const html = '<!doctype html><html lang="'+lang+'"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>'+title+
    ' · RIG</title><style>body{margin:3rem auto;padding:0 1.25rem;max-width:28rem;background:#111617;color:#f4f6f5;font:1rem/1.5 system-ui}form{margin:.75rem 0}button,a{font:inherit}button,.signin-options a{cursor:pointer;background:#252d2e;border:1px solid #697675;border-radius:.65rem;color:inherit;padding:.65rem 1rem}a{color:#a5dfbd}.signin-options{display:grid;gap:.75rem}.signin-options form{margin:0}.signin-options a,.signin-options button{box-sizing:border-box;width:100%;text-align:center;text-decoration:none}</style><main><h1>'+
    title+'</h1>'+body+'</main></html>';
  return new Response(html,{status, headers:{...commonHeaders,'referrer-policy':'same-origin','content-type':'text/html; charset=utf-8'}});
}

function redirect(location, cookies=[]) {
  const response = new Response(null,{status:303,headers:{...commonHeaders,location}});
  for (const value of cookies) response.headers.append('set-cookie',value);
  return response;
}

function strictOrigin(req,origin) {
  return req.headers.get('origin') === origin && [null,'same-origin','none'].includes(req.headers.get('sec-fetch-site'));
}

function exact(params,names) {
  return [...params].length === names.length && names.every(name => params.getAll(name).length === 1);
}

async function readForm(req,limit) {
  if (!/^application\/x-www-form-urlencoded(?:\s*;|$)/i.test(req.headers.get('content-type') ?? '')) throw Error();
  const size = req.headers.get('content-length');
  if (size !== null && (!/^\d+$/.test(size) || Number(size)>limit)) throw Error();
  const reader = req.body?.getReader();
  if (!reader) return new URLSearchParams();
  const chunks = [];
  let count = 0;
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      count += chunk.value.byteLength;
      if (count > limit) { await reader.cancel(); throw Error(); }
      chunks.push(chunk.value);
    }
  } finally {reader.releaseLock();}
  const bytes = new Uint8Array(count);
  let offset=0;
  for (const chunk of chunks) {bytes.set(chunk,offset);offset+=chunk.length;}
  return new URLSearchParams(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
}

function validReturn(value,origin) {
  if (typeof value !== 'string' || value.length > 1024 || !/^\/(?!\/)/.test(value) || /[\\#\x00-\x20\x7f]/.test(value)) return false;
  const url = URL.parse(value,origin);
  if (!url || url.origin !== origin || url.pathname+url.search !== value) return false;
  if (['/','/android/','/multiuser/','/auth/methods'].includes(url.pathname)) return !url.search;
  // The existing Android and Claude consent routes validate their own clients and
  // show their original confirmation screen after sign-in.
  return ['/native/signin','/connect/authorize'].includes(url.pathname) && Boolean(url.search);
}

function form(path,label,back) {
  const hidden = back ? '<input type="hidden" name="return_to" value="'+htmlEscape(back)+'">' : '';
  const cleanup=path==='/auth/signout' ? '<input type="hidden" name="cleanup" value="trial">' : '';
  return '<form method="post" action="'+path+'">'+hidden+cleanup+'<button type="submit">'+label+'</button></form>';
}

export function socialSignInPage(lang, providers, back, {title=text[lang].choose, intro='',includeHosted=true}={}) {
  const signIn=text[lang].signin;
  const hosted='/signin-with-chatgpt?return_to='+encodeURIComponent(back);
  const choices=(includeHosted?'<a href="'+htmlEscape(hosted)+'">'+signIn+' ChatGPT</a>':'')+
    providers.map(provider=>form('/auth/start/'+provider,signIn+' '+labels[provider],back)).join('');
  return page(lang,title,(intro?'<p>'+htmlEscape(intro)+'</p>':'')+'<div class="signin-options">'+choices+'</div>'+(includeHosted?'<p>'+socialLoginCopy(lang).returning+'</p>':''));
}

async function lookup(action) {
  try { return await action(); }
  catch (cause) {
    const status = [401,403,409].includes(cause?.status) ? cause.status : 503;
    throw Object.assign(Error('Account service unavailable.'), {status});
  }
}

const signedAccount = ctx => Boolean(ctx && ['sites','social'].includes(ctx.authSource) &&
  typeof ctx.subjectHash === 'string' && hashPattern.test(ctx.subjectHash) && userPattern.test(ctx.userId ?? ''));

export async function handleSocialLogin(req,env,{context,store,hasHostedLogin=()=>false,authorizeUrl=socialAuthorizeUrl,exchange=socialExchange}) {
  const url = new URL(req.url), path = url.pathname, origin=url.origin;
  if (!path.startsWith('/auth/') || path === '/auth/link-proof.js') return null;
  const lang=language(req.headers.get('accept-language')), t=text[lang];
  const backLink='<p><a href="/">'+t.back+'</a></p>';
  const failure = (status=400,message=status===503?t.unavailable:t.retry) => page(lang,message,backLink,status);
  if (origin!==productionSite || env.RIG_SITES_PRODUCER_ORIGIN!==origin) return failure(404);
  const choices=enabledSocialProviders(env,{allowPilot:true});
  const {pilotUserId}=socialPolicy(env);
  const pilotDevice=connectorPolicy(env).mode==='pilot';
  const deviceCopy=firstDeviceText[lang];
  const deviceLink='<a href="/auth/device">'+deviceCopy.title+'</a>';
  const deviceHelp=pilotDevice ? deviceCopy.confirm+' '+deviceLink : t.device;
  const deviceFailure=()=>page(lang,t.confirm,'<p>'+deviceHelp+'</p>'+backLink,403);
  const cookieHeader=req.headers.get('cookie');
  const cleanupPage=(userId,back)=>page(lang,t.logout,'<a id="rigSignedOut" data-user-id="'+userId+'" href="'+htmlEscape(back)+'">'+t.back+'</a><script src="/auth/signout-cleanup.js" defer></script>');
  if (path==='/auth/signed-out') {
    if (req.method!=='GET'||url.search) return failure(404);
    const receipt=await readSocialTransactionCookie(env,origin,cookieHeader,'signedOut');
    // The hosted sign-out has its own redirect. A cancelled or incomplete
    // sign-out (including a newly signed-in account) must not erase a draft.
    const result=receipt && !hasHostedLogin(req) && !readSocialSessionCookie(cookieHeader)
      ? cleanupPage(receipt.userId,receipt.returnTo) : redirect(receipt?.returnTo ?? '/');
    result.headers.append('set-cookie',clearSocialTransactionCookie('signedOut'));
    return result;
  }
  // An already issued local session can still be removed from this browser if
  // direct sign-in has been switched off or a provider's credentials changed.
  if (path==='/auth/signout') {
    const allowed = value => value==='/' || value==='/android/' || value==='/multiuser/' || (pilotUserId && value==='/auth/methods');
    if (req.method==='GET') {
      const back=url.searchParams.get('return_to') ?? '/';
      if ((url.search && !exact(url.searchParams,['return_to'])) || !allowed(back)) return failure();
      return page(lang,t.logout,form('/auth/signout',t.logout,back)+backLink);
    }
    if (req.method!=='POST' || url.search || !strictOrigin(req,origin)) return failure(403);
    let back='/', cleanup=false;
    try {
      if (req.body!==null) {
        const fields=await readForm(req,1024);
        back=fields.get('return_to');
        cleanup=fields.get('cleanup')==='trial';
        if (!exact(fields,cleanup?['return_to','cleanup']:['return_to']) || !allowed(back)) return failure();
      }
    } catch { return failure(); }
    const token=readSocialSessionCookie(cookieHeader);
    let result;
    try {
      // The Sites dispatcher already authenticated its own login on this request.
      // Logout must work independently of wallet reads and conflicting sessions.
      const hosted=hasHostedLogin(req);
      const hostedAccount=cleanup && hosted
        ? context(req,env,{allowSocial:false,signal:AbortSignal.timeout(2000)}).catch(()=>null)
        : null;
      const revoked=token ? await store('revoke',{token},null) : null;
      if (token && revoked?.revoked!==true) throw Error('Revocation unconfirmed');
      const ctx=await hostedAccount;
      const directId=userPattern.test(revoked?.userId ?? '') ? revoked.userId : null;
      // A conflicting browser has no single active account. Never guess which
      // person's draft to remove, even when both logins are being signed out.
      const userId=hosted ? (signedAccount(ctx) && (!directId || directId===ctx.userId) ? ctx.userId : null) : directId;
      const next=hosted?'/signout-with-chatgpt?return_to='+encodeURIComponent(back):back;
      result=redirect(next);
      if (cleanup && userId) {
        if (!hosted) result=cleanupPage(userId,back);
        else if (socialCookieReady(env)) {
          const receipt=await makeSocialTransactionCookie(env,origin,{phase:'signedOut',userId,returnTo:back});
          result=redirect('/signout-with-chatgpt?return_to=%2Fauth%2Fsigned-out',[receipt]);
        }
      }
    } catch {
      // A retry needs the existing opaque token until the private store confirms
      // revocation. Local logout must not report an unconfirmed server change.
      return page(lang,t.unavailable,form('/auth/signout',t.logout,back)+backLink,503);
    }
    for (const clear of [clearSocialSessionCookie(),clearSocialTransactionCookie('authorize'),clearSocialTransactionCookie('complete')]) result.headers.append('set-cookie',clear);
    return result;
  }
  if (!choices.length) return failure(404);
  const callback = provider => origin+'/auth/callback/'+provider;
  const pilotBrowser=await hasPilotTicket(req,env,pilotUserId);
  const pilotHost=ctx=>signedAccount(ctx) && ctx.authSource==='sites' && ctx.userId===pilotUserId;
  const permittedTx=tx=>tx?.pilotUserId===pilotUserId && (!pilotUserId || tx.linkHash!==null || (pilotBrowser && pilotSignInReturn(tx.returnTo,env)));
  const currentAccount=()=>lookup(()=>context(req,env,{pilotAdmission:Boolean(pilotUserId)}));
  const sameSitePost = () => req.method==='POST' && !url.search && strictOrigin(req,origin);
  try {
    if (path==='/auth/signin' && req.method==='GET') {
      if (pilotUserId) return failure(404);
      if (url.search && !exact(url.searchParams,['return_to'])) return failure();
      const back=url.searchParams.get('return_to') ?? '/';
      if (!validReturn(back,origin)) return failure();
      const ctx=await currentAccount();
      if (ctx) return signedAccount(ctx) ? redirect(back) : failure(403);
      return socialSignInPage(lang,choices,back);
    }
    if (path==='/auth/device') {
      if (req.method!=='GET' || url.search || !pilotDevice) return failure(404);
      if (!hasHostedLogin(req)) {
        // The methods page resolves direct sessions and pilot tickets. Only the
        // original hosted identity may proceed to first-device registration.
        if (readSocialSessionCookie(cookieHeader) || pilotBrowser) return redirect('/auth/methods');
        return redirect('/signin-with-chatgpt?return_to='+encodeURIComponent(path));
      }
      const ctx=await lookup(()=>context(req,env,{requirePilotAccount:true}));
      if (!pilotHost(ctx)) return failure(403);
      const response=await ctx.request('/api/security');
      if (!response.ok) return failure(503);
      const status=await response.json();
      if (status.configured===true && status.activeCredentialCount===1) return redirect('/auth/methods');
      if (status.configured!==false || status.activeCredentialCount!==0) return failure(503);
      const copy=firstDeviceText[lang];
      return page(lang,copy.title,'<p>'+copy.help+'</p><button type="button" id="rigFirstDevice" data-user="'+ctx.userId+'" data-label="'+htmlEscape(copy.label)+'" data-failed="'+htmlEscape(copy.failed)+'" data-locked="'+htmlEscape(copy.locked)+'">'+copy.title+'</button>'+
        '<p id="rigDeviceStatus" role="status"></p><a href="/auth/methods">'+copy.back+'</a><script src="/auth/link-proof.js" defer></script>');
    }
    if (path==='/auth/methods' && req.method==='GET' && !url.search) {
      const ctx=await currentAccount();
      if (pilotUserId) {
        if (!ctx) return pilotBrowser
          ? page(lang,t.choose,form('/auth/start/google',t.signin+' Google','/'))
          : redirect('/signin-with-chatgpt?return_to='+encodeURIComponent(path));
        if (!pilotHost(ctx)) return ctx.authSource==='social' && ctx.userId===pilotUserId ? redirect('/') : failure(404);
        if (pilotBrowser) return page(lang,t.methods,'<p>'+t.pilotLinked+'</p>'+form('/auth/signout',t.logout,path)+backLink);
      }
      if (!signedAccount(ctx)) return redirect('/auth/signin?return_to='+encodeURIComponent(path));
      const options=choices.map(p=>form('/auth/link/'+p,t.link+' '+labels[p],path)).join('');
      const device=pilotDevice ? '<p>'+deviceLink+'</p>' : '';
      return page(lang,t.methods,'<p>'+t.explain+'</p>'+device+options+form('/auth/signout',t.logout,'/')+backLink);
    }
    const start=/^\/auth\/(start|link)\/(google|apple)$/.exec(path);
    if (start) {
      if (!choices.includes(start[2])) return failure(404);
      if (!sameSitePost()) return failure(403);
      const params=await readForm(req,4096);
      const returnTo=params.get('return_to');
      if (!exact(params,['return_to']) || !validReturn(returnTo,origin)) return failure();
      const ctx=await currentAccount(), linking=start[1]==='link';
      if (pilotUserId) {
        const allowed=linking ? pilotHost(ctx) && returnTo==='/auth/methods' : pilotBrowser && pilotSignInReturn(returnTo,env);
        if (!allowed) return failure(403);
      }
      if (linking && !signedAccount(ctx)) return failure(401);
      if (!linking && ctx) return page(lang,t.signed,'<a href="/auth/methods">'+t.methods+'</a>',409);
      const tx={provider:start[2],phase:'authorize',state:randomSocialToken(),nonce:randomSocialToken(),verifier:randomSocialToken(),
        returnTo,linkHash:linking?ctx.subjectHash:null,...(pilotUserId?{pilotUserId}:{})};
      return redirect(await authorizeUrl(tx.provider,env,{...tx,redirectUri:callback(tx.provider)}),
        [await makeSocialTransactionCookie(env,origin,tx),clearSocialTransactionCookie('complete')]);
    }
    const incoming=/^\/auth\/callback\/(google|apple)$/.exec(path);
    if (incoming) {
      const p=incoming[1];
      if (!choices.includes(p) || (p==='google' ? req.method!=='GET' : req.method!=='POST' || url.search)) return failure();
      const appleOrigin=req.headers.get('origin');
      if (p==='apple' && appleOrigin && !['null','https://appleid.apple.com'].includes(appleOrigin)) return failure(403);
      const params=p==='apple'?await readForm(req,8192):url.searchParams;
      const tx=await readSocialTransactionCookie(env,origin,cookieHeader,'authorize');
      if (!tx || !permittedTx(tx) || tx.provider!==p || params.getAll('state').length!==1 || params.get('state')!==tx.state ||
          params.has('error') || params.getAll('code').length!==1 ||
          (params.has('iss') && (params.getAll('iss').length!==1 || params.get('iss')!==(p==='google'?'https://accounts.google.com':'https://appleid.apple.com')))) return failure();
      const sealed=await makeSocialTransactionCookie(env,origin,{...tx,phase:'complete',code:params.get('code')});
      return redirect('/auth/complete',[sealed,clearSocialTransactionCookie('authorize')]);
    }
    if (path!=='/auth/complete' && path!=='/auth/link-options') return failure(404);
    const options=path==='/auth/link-options';
    if (url.search || (options ? !sameSitePost() : req.method!=='GET' && !sameSitePost())) return failure(403);
    const tx=await readSocialTransactionCookie(env,origin,cookieHeader,'complete');
    if (!tx || !permittedTx(tx) || !choices.includes(tx.provider) || !validReturn(tx.returnTo,origin)) return failure();
    const ctx=await currentAccount();
    const linking=tx.linkHash!==null;
    // A browser arriving from Apple might not carry its Lax/Strict Sites
    // cookies on the form POST. Bind the original account again here.
    if (linking && pilotUserId && !pilotHost(ctx)) return failure(403);
    if (linking ? !signedAccount(ctx) || ctx.subjectHash!==tx.linkHash : Boolean(ctx)) return failure(403);
    if (options) {
      if (!linking || req.body !== null) return failure(403);
      try {
        const result=await lookup(()=>store('link-options',{provider:tx.provider,state:tx.state},ctx));
        if (!result || typeof result !== 'object') return deviceFailure();
        return Response.json(result,{headers:commonHeaders});
      } catch (error) { return error.status===503 ? failure(503) : deviceFailure(); }
    }
    if (linking && req.method==='GET') {
      const proofForm='<form method="post" action="/auth/complete" id="rigLinkProof"><input type="hidden" name="verification"><button type="submit">'+
        t.confirm+'</button></form><script src="/auth/link-proof.js" defer></script>';
      return page(lang,t.confirm,'<p>'+t.explain+'</p><p>'+deviceHelp+'</p>'+proofForm+backLink);
    }
    if (!linking && req.method!=='GET') return failure(403);
    let proof;
    if (linking) {
      const params=await readForm(req,49152);
      const input=params.get('verification');
      if (!exact(params,['verification']) || !input || new TextEncoder().encode(input).length>16384) return deviceFailure();
      try { proof=JSON.parse(input); } catch { return deviceFailure(); }
      if (!proof || typeof proof!=='object' || Array.isArray(proof) || !Object.keys(proof).length) return deviceFailure();
    }
    const consumed=await lookup(()=>store('consume-exchange',{state:tx.state},null));
    if (consumed?.consumed!==true) return failure(503);
    const identity=await exchange(tx.provider,env,{code:tx.code,nonce:tx.nonce,verifier:tx.verifier,redirectUri:callback(tx.provider)});
    const payload={provider:tx.provider,issuer:identity.issuer,subject:identity.subject};
    if (linking) {payload.state=tx.state;payload.verification=proof;}
    const session=await lookup(()=>store('session',payload,linking?ctx:null));
    if (!session || !userPattern.test(session.userId ?? '') || !hashPattern.test(session.subjectHash ?? '') ||
        (pilotUserId && session.userId!==pilotUserId) || (linking && (session.subjectHash!==tx.linkHash || session.userId!==ctx.userId))) return failure(403);
    if (linking) {
      if (session.linked!==true || Object.hasOwn(session,'token')) return failure(503);
      const cookies=[clearSocialTransactionCookie('complete')];
      if (pilotUserId) cookies.push(await makeSocialTransactionCookie(env,origin,{phase:'pilot',userId:pilotUserId}));
      return redirect(tx.returnTo,cookies);
    }
    const cookies=[makeSocialSessionCookie(session.token),clearSocialTransactionCookie('complete')];
    if (pilotUserId) cookies.push(clearSocialTransactionCookie('pilot'));
    return redirect(tx.returnTo,cookies);
  } catch (error) { return failure(error.status ?? 400); }
}
