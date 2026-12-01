import {base64url} from 'jose';

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', {fatal:true});
const names = {authorize:'__Host-rig-social-authorize', complete:'__Host-rig-social-complete', signedOut:'__Host-rig-social-signed-out', pilot:'__Host-rig-social-pilot'};
const sessionName = '__Host-rig-social-session';
const transactionSeconds = 5 * 60;
const sessionSeconds = 7 * 24 * 60 * 60;
const maxCookieSize = 3800;
const opaqueToken = /^rig_social_[A-Za-z0-9_-]{43}$/;
const transactionToken = /^[A-Za-z0-9_-]{43}$/;
const hasPhase = phase => typeof phase === 'string' && Object.hasOwn(names, phase);

export function socialCookieReady(env) {
  return typeof env?.RIG_SOCIAL_COOKIE_KEY === 'string' && /^[a-fA-F0-9]{64}$/.test(env.RIG_SOCIAL_COOKIE_KEY);
}

export function randomSocialToken() {
  return base64url.encode(crypto.getRandomValues(new Uint8Array(32)));
}

async function encryptionKey(env) {
  if (!socialCookieReady(env)) throw Error('Sign-in cookie key unavailable.');
  const bytes = Uint8Array.from(env.RIG_SOCIAL_COOKIE_KEY.match(/../g), part => Number.parseInt(part, 16));
  return crypto.subtle.importKey('raw', bytes, 'AES-GCM', false, ['encrypt','decrypt']);
}

function cookie(name, value, seconds, sameSite) {
  return name + '=' + value + '; Path=/; Max-Age=' + seconds + '; Secure; HttpOnly; SameSite=' + sameSite;
}

function readCookie(header, name) {
  if (typeof header !== 'string' || header.length > 24576 || /[\r\n\0]/.test(header)) return null;
  const items = header.split(';');
  if (items.length > 128) return null;
  let found = null;
  for (const item of items) {
    const pair = item.trim();
    const equals = pair.indexOf('=');
    if (equals < 0) {
      if (pair === name) return null;
      continue;
    }
    if (pair.slice(0, equals).trim() !== name) continue;
    if (found !== null || pair.slice(0, equals) !== name || pair.length > maxCookieSize) return null;
    found = pair.slice(equals + 1);
  }
  return found;
}

function originAllowed(origin) {
  if (typeof origin !== 'string' || origin.length > 512) return false;
  const url = URL.parse(origin);
  return url?.protocol === 'https:' && url.origin === origin;
}

function allowedReturn(value, origin) {
  if (typeof value !== 'string' || !value.startsWith('/') || value.startsWith('//') ||
      /[\\\x00-\x20\x7f]/.test(value) || encoder.encode(value).length > 1024) return false;
  const url = URL.parse(value, origin);
  return url?.origin === origin && !url.pathname.startsWith('//');
}

const commonFields = ['provider','phase','nonce','verifier','state','returnTo','linkHash'];
function validTransaction(tx, origin, phase) {
  if (!tx || typeof tx !== 'object' || Array.isArray(tx) || tx.phase !== phase || !hasPhase(phase)) return false;
  if (phase === 'pilot') {
    return Object.keys(tx).length===2 && typeof tx.userId==='string' && /^u-[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(tx.userId);
  }
  if (phase === 'signedOut') {
    return Object.keys(tx).length===3 && ['/', '/android/', '/multiuser/', '/auth/methods'].includes(tx.returnTo) &&
      typeof tx.userId==='string' && /^u-[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(tx.userId);
  }
  const fields = [...commonFields];
  if (phase==='complete') fields.push('code');
  if (Object.hasOwn(tx,'pilotUserId')) {
    if (tx.provider!=='google' || typeof tx.pilotUserId!=='string' || !/^u-[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(tx.pilotUserId)) return false;
    fields.push('pilotUserId');
  }
  return Object.keys(tx).length === fields.length && fields.every(field => Object.hasOwn(tx,field)) &&
    (tx.provider === 'google' || tx.provider === 'apple') &&
    [tx.nonce,tx.verifier,tx.state].every(value => typeof value === 'string' && transactionToken.test(value)) &&
    allowedReturn(tx.returnTo, origin) && (tx.linkHash === null || (typeof tx.linkHash === 'string' && /^[a-f0-9]{64}$/.test(tx.linkHash))) &&
    (phase !== 'complete' || (typeof tx.code === 'string' && /^[!-~]{1,4096}$/.test(tx.code)));
}

function algorithm(origin, phase, iv) {
  return {name:'AES-GCM', iv, additionalData:encoder.encode(JSON.stringify(['rig-social',1,origin,phase])), tagLength:128};
}

const sameSite = phase => phase === 'authorize' ? 'None' : 'Lax';
export async function makeSocialTransactionCookie(env, origin, transaction, {now=Date.now()}={}) {
  const phase = transaction?.phase;
  if (!originAllowed(origin) || !validTransaction(transaction, origin, phase) || !Number.isSafeInteger(now) ||
      now < 0 || !Number.isSafeInteger(now + transactionSeconds*1000)) throw Error('Invalid sign-in transaction.');
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const payload = encoder.encode(JSON.stringify({v:1, aud:origin, iat:now, exp:now + transactionSeconds*1000, tx:transaction}));
  if (payload.length > maxCookieSize) throw Error('Sign-in transaction is too large.');
  const ciphertext = await crypto.subtle.encrypt(algorithm(origin, phase, iv), await encryptionKey(env), payload);
  const value = 'v1.' + base64url.encode(iv) + '.' + base64url.encode(new Uint8Array(ciphertext));
  const result = cookie(names[phase], value, transactionSeconds, sameSite(phase));
  if (result.length > maxCookieSize) throw Error('Sign-in transaction is too large.');
  return result;
}

export async function readSocialTransactionCookie(env, origin, cookieHeader, phase, {now=Date.now()}={}) {
  try {
    if (!originAllowed(origin) || !hasPhase(phase) || !Number.isSafeInteger(now) || now < 0) return null;
    const value = readCookie(cookieHeader, names[phase]);
    if (!value || !/^v1\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{22,}$/.test(value)) return null;
    const [, ivText, encoded] = value.split('.');
    const iv = base64url.decode(ivText), ciphertext = base64url.decode(encoded);
    if (base64url.encode(ciphertext) !== encoded) return null;
    const bytes = await crypto.subtle.decrypt(algorithm(origin, phase, iv), await encryptionKey(env), ciphertext);
    const record = JSON.parse(decoder.decode(bytes));
    if (record.v !== 1 || record.aud !== origin || !Number.isSafeInteger(record.iat) || !Number.isSafeInteger(record.exp) ||
        record.iat < 0 || now < record.iat || now >= record.exp || record.exp !== record.iat + transactionSeconds*1000 ||
        !validTransaction(record.tx, origin, phase)) return null;
    return record.tx;
  } catch {
    return null;
  }
}

export function clearSocialTransactionCookie(phase) {
  if (!hasPhase(phase)) throw Error('Unknown sign-in phase.');
  return cookie(names[phase], '', 0, sameSite(phase));
}

export function makeSocialSessionCookie(token) {
  if (typeof token !== 'string' || !opaqueToken.test(token)) throw Error('Invalid sign-in session.');
  return cookie(sessionName, token, sessionSeconds, 'Lax');
}

export function readSocialSessionCookie(cookieHeader) {
  const value = readCookie(cookieHeader, sessionName);
  return typeof value === 'string' && opaqueToken.test(value) ? value : null;
}

export const clearSocialSessionCookie = () => cookie(sessionName, '', 0, 'Lax');
