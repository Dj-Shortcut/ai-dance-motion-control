import {authenticateProductionSites} from './production-bridge-auth.mjs';
import {validateProductionTenant} from './production-tenant.mjs';
import {sitesDigest, sitesSocialAuthPath, SOCIAL_SERVICE_SUBJECT} from './sites-bridge-protocol.mjs';
import {socialPolicy} from './social-policy.mjs';
import {playReviewSubject} from './native-play-review.mjs';
import {isNativeTransport} from './native-passkey.mjs';
import {linkOptions,verifyLinkProof} from './social-link-proof.mjs';
import {beginSocialSession, consumeSocialExchange, resolveSocialSession, revokeSocialSession} from './social-store.mjs';

const userId = /^u-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const reply = (body,status=200) => Response.json(body,{status,headers:{
  'cache-control':'no-store','x-content-type-options':'nosniff','referrer-policy':'no-referrer'
}});
const unavailable = () => reply({error:'social_login_unavailable'},503);

function fields(value, names) {
  return value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === names.length && names.every(name => Object.hasOwn(value,name) && typeof value[name] === 'string');
}

// Only the verified Sites signer can present provider claims or an account-link
// subject. Browser cookies are opaque bearer tokens whose lookup remains here.
export async function handleSocialStoreRequest(req,env) {
  const url = new URL(req.url);
  const policy=socialPolicy(env);
  const revoke=url.pathname==='/api/internal/social/revoke';
  if ((policy.mode==='off' && !revoke) || isNativeTransport(env) ||
      !sitesSocialAuthPath(url.pathname+url.search,req.method)) return reply({error:'not_found'},404);

  try {
    const live = await validateProductionTenant(env);
    const owner = env.RIG_PRODUCTION_OWNER_USER_ID;
    const reviewer = env.RIG_PLAY_REVIEW_USER_ID;
    if (!live || !userId.test(owner || '') ||
        (reviewer !== undefined && !userId.test(reviewer || '')) ||
        (env.RIG_PLAY_REVIEW_ENABLED === 'yes' && !reviewer)) return unavailable();
    const signed = await authenticateProductionSites(req,env,{allowSocialAuth:true});
    if (!signed) return reply({error:'invalid_authentication'},401);
    const serviceHash = await sitesDigest(new TextEncoder().encode(signed.siteId+'\0'+SOCIAL_SERVICE_SUBJECT));
    const service = signed.subjectHash === serviceHash;
    const create = url.pathname === '/api/internal/social/session';
    const consume = url.pathname === '/api/internal/social/consume-exchange';
    const getOptions = url.pathname === '/api/internal/social/link-options';
    const pilotAccount=url.pathname==='/api/internal/social/pilot-account';
    if ((pilotAccount && !policy.pilotUserId) || ((getOptions||pilotAccount) && service) || (consume && !service) ||
        (!create && !consume && !getOptions && !pilotAccount && !service)) return reply({error:'not_allowed'},403);
    // authenticateProductionSites has already checked the HMAC, nonce and the
    // route-specific maximum on the exact bytes supplied in this request.
    if (!/^application\/json(?:\s*;|$)/i.test(signed.request.headers.get('content-type') || '')) {
      return reply({error:'invalid_request'},400);
    }
    let input;
    try { input = await signed.request.json(); } catch { return reply({error:'invalid_request'},400); }
    const options = {siteId:signed.siteId, protectedUserIds:reviewer ? [owner,reviewer] : [owner],pilotUserId:policy.pilotUserId};
    // Require both independently configured services to agree before writing
    // any account data. The marker is inside the signed server request.
    if (!revoke) {
      if (!input || typeof input!=='object' || Array.isArray(input) || input.pilotUserId!==policy.pilotUserId) return reply({error:'not_allowed'},403);
      if (policy.pilotUserId) {
        if (options.protectedUserIds.includes(policy.pilotUserId) || signed.subjectHash===await playReviewSubject(policy.pilotUserId) || ((create||getOptions) && input.provider!=='google')) return reply({error:'not_allowed'},403);
        delete input.pilotUserId;
      }
    }
    const account = {...options,subjectHash:signed.subjectHash};
    const invalid = () => reply({error:'invalid_request'},400);
    if(consume) {
      if(!fields(input,['state']) || !/^[A-Za-z0-9_-]{43}$/.test(input.state)) return invalid();
      return await consumeSocialExchange(live.DB,{siteId:signed.siteId,state:input.state})
        ? reply({consumed:true},201) : reply({error:'oauth_transaction_used'},409);
    }
    if(pilotAccount) {
      if(!fields(input,[])) return reply({error:'not_allowed'},403);
      const existing=await live.DB.prepare('SELECT user_id FROM rig_sites_identities WHERE site_id=? AND subject_hash=? AND user_id=?')
        .bind(signed.siteId,signed.subjectHash,policy.pilotUserId).first();
      return existing ? reply({userId:existing.user_id}) : reply({error:'not_allowed'},403);
    }
    if(getOptions || (create && !service)){
      if(!input || !['google','apple'].includes(input.provider) || !/^[A-Za-z0-9_-]{43}$/.test(input.state||''))return invalid();
      if(getOptions){
        if(!fields(input,['provider','state']))return invalid();
        const result=await linkOptions(live.DB,account,input.provider,input.state);
        return result ? reply(result) : reply({error:'enrolled_device_required'},403);
      }
      const {verification,state,...identity}=input;
      if(!fields(identity,['provider','issuer','subject']) || !verification || typeof verification!=='object')return invalid();
      if(!await verifyLinkProof(live.DB,account,input.provider,state,verification))return reply({error:'invalid_device_proof'},403);
      input=identity;
    }
    if (!fields(input,create ? ['provider','issuer','subject'] : ['token'])) return invalid();
    if (create) {
      const result = await beginSocialSession(live.DB,{...options,...input,...(service ? {} : {linkSubjectHash:signed.subjectHash})});
      return result ? reply(result,service ? 201 : 200) : reply({error:'identity_unavailable'},403);
    }
    if (url.pathname === '/api/internal/social/resolve') {
      const session = await resolveSocialSession(live.DB,{...options,token:input.token});
      return session ? reply(session) : reply({error:'invalid_session'},401);
    }
    const revokedUserId=await revokeSocialSession(live.DB,{...options,token:input.token});
    return reply(revokedUserId ? {revoked:true,userId:revokedUserId} : {revoked:true});
  } catch { return unavailable(); }
}
