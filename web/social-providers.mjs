import {createRemoteJWKSet, customFetch, importPKCS8, jwtVerify, SignJWT} from 'jose';
import {nativePkceChallenge} from './native-auth.mjs';

// From the providers' OIDC discovery documents. No endpoint or key URL comes from a token.
const providers = {
  google: {
    issuer: 'https://accounts.google.com',
    authorize: 'https://accounts.google.com/o/oauth2/v2/auth',
    token: 'https://oauth2.googleapis.com/token',
    keys: 'https://www.googleapis.com/oauth2/v3/certs',
  },
  apple: {
    issuer: 'https://appleid.apple.com',
    authorize: 'https://appleid.apple.com/auth/authorize',
    token: 'https://appleid.apple.com/auth/token',
    keys: 'https://appleid.apple.com/auth/keys',
  },
};
const secureRandomToken = /^[A-Za-z0-9._~-]{22,128}$/;
const pkceVerifier = /^[A-Za-z0-9._~-]{43,128}$/;
const appleIdentifier = /^[A-Z0-9]{10}$/;
// Validate the envelope type without embedding any key or certificate material.
function pkcs8Envelope(value) {
  if (typeof value !== 'string' || value.length > 4096) return false;
  const match = /^-----BEGIN ([A-Z ]+)-----\n([A-Za-z0-9+/=\n]+)\n-----END \1-----$/.exec(value.trim().replaceAll('\r\n','\n'));
  return match?.[1] === 'PRIVATE KEY';
}
const defaultFetch = (url, options) => globalThis.fetch(url, options);
const cachedKeys = new WeakMap();

function appleServicesId(value) {
  if (typeof value !== 'string' || value.length > 255) return false;
  const labels = value.split('.');
  return labels.length > 1 && labels.every(label => /^[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*$/.test(label));
}

function configured(env, provider) {
  if (provider === 'google') {
    return typeof env.RIG_GOOGLE_CLIENT_ID === 'string' &&
      /^[A-Za-z0-9._-]+\.apps\.googleusercontent\.com$/.test(env.RIG_GOOGLE_CLIENT_ID) &&
      typeof env.RIG_GOOGLE_CLIENT_SECRET === 'string' && /^\S{1,4096}$/.test(env.RIG_GOOGLE_CLIENT_SECRET);
  }
  return provider === 'apple' && appleServicesId(env.RIG_APPLE_CLIENT_ID) &&
    appleIdentifier.test(env.RIG_APPLE_TEAM_ID ?? '') && appleIdentifier.test(env.RIG_APPLE_KEY_ID ?? '') &&
    pkcs8Envelope(env.RIG_APPLE_PRIVATE_KEY);
}

export function socialProviders(env) {
  return Object.keys(providers).filter(provider => configured(env, provider));
}

function clientId(provider, env) {
  if (!configured(env, provider)) throw Error('Sign-in provider unavailable.');
  return provider === 'google' ? env.RIG_GOOGLE_CLIENT_ID : env.RIG_APPLE_CLIENT_ID;
}

function checkRequest(provider, nonce, verifier, redirectUri) {
  const callback = new URL(redirectUri);
  if (callback.protocol !== 'https:' || callback.username || callback.password || callback.search || callback.hash ||
      typeof nonce !== 'string' || !secureRandomToken.test(nonce) ||
      (provider === 'google' && (typeof verifier !== 'string' || !pkceVerifier.test(verifier)))) throw Error('Invalid sign-in request.');
}

export async function socialAuthorizeUrl(provider, env, {state, nonce, verifier, redirectUri}) {
  const id = clientId(provider, env);
  checkRequest(provider, nonce, verifier, redirectUri);
  if (typeof state !== 'string' || !secureRandomToken.test(state)) throw Error('Invalid sign-in request.');
  const url = new URL(providers[provider].authorize);
  url.search = new URLSearchParams({client_id: id, redirect_uri: redirectUri, response_type: 'code', scope: 'openid', state, nonce});
  if (provider === 'google') {
    url.searchParams.set('prompt', 'select_account');
    url.searchParams.set('code_challenge_method', 'S256');
    url.searchParams.set('code_challenge', await nativePkceChallenge(verifier));
  } else {
    url.searchParams.set('response_mode', 'form_post');
  }
  return url.href;
}

async function appleClientSecret(env) {
  const key = await importPKCS8(env.RIG_APPLE_PRIVATE_KEY.trim(), 'ES256');
  return new SignJWT({})
    .setProtectedHeader({alg:'ES256', kid:env.RIG_APPLE_KEY_ID})
    .setIssuer(env.RIG_APPLE_TEAM_ID).setSubject(env.RIG_APPLE_CLIENT_ID)
    .setAudience(providers.apple.issuer).setIssuedAt().setExpirationTime('5m').sign(key);
}

function signingKeys(provider, fetchImpl) {
  let cache = cachedKeys.get(fetchImpl);
  if (!cache) {
    cache = new Map();
    cachedKeys.set(fetchImpl, cache);
  }
  if (!cache.has(provider)) {
    cache.set(provider, createRemoteJWKSet(new URL(providers[provider].keys), {[customFetch]: fetchImpl}));
  }
  return cache.get(provider);
}

export async function socialExchange(provider, env, {code, nonce, verifier, redirectUri, fetchImpl = defaultFetch}) {
  try {
    const id = clientId(provider, env);
    checkRequest(provider, nonce, verifier, redirectUri);
    if (typeof code !== 'string' || !/^[!-~]{1,4096}$/.test(code)) throw Error();
    const params = new URLSearchParams({client_id:id, grant_type:'authorization_code', code, redirect_uri:redirectUri});
    if (provider === 'google') {
      params.set('client_secret', env.RIG_GOOGLE_CLIENT_SECRET);
      params.set('code_verifier', verifier);
    } else {
      params.set('client_secret', await appleClientSecret(env));
    }
    const spec = providers[provider];
    const response = await fetchImpl(spec.token, {method:'POST', redirect:'error', signal:AbortSignal.timeout(8000),
      headers:{'Content-Type':'application/x-www-form-urlencoded', Accept:'application/json'}, body:params.toString()});
    if (response.status !== 200) throw Error();
    const tokens = await response.json();
    if (typeof tokens.id_token !== 'string' || tokens.id_token.length > 32768) throw Error();
    const {payload} = await jwtVerify(tokens.id_token, signingKeys(provider, fetchImpl), {
      issuer:provider === 'google' ? [spec.issuer, 'accounts.google.com'] : spec.issuer,
      audience:id, algorithms:['RS256'], requiredClaims:['exp','iat','nonce','sub'], maxTokenAge:'10m', clockTolerance:15,
    });
    const audience = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
    if (audience.length !== 1 || audience[0] !== id || (Object.hasOwn(payload,'azp') && payload.azp !== id) ||
        payload.nonce !== nonce || payload.exp <= payload.iat || typeof payload.sub !== 'string' ||
        !/^[\x21-\x7e]{1,255}$/.test(payload.sub)) throw Error();
    return {issuer:spec.issuer, subject:payload.sub};
  } catch {
    // Provider messages, codes, access tokens and ID tokens must never reach the UI or logs.
    throw Error('Sign-in verification failed.');
  }
}
