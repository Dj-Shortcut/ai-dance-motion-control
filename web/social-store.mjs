import {sitesDigest} from './sites-bridge-protocol.mjs';
import {playReviewSubject} from './native-play-review.mjs';

export const SOCIAL_SESSION_TTL = 7 * 24 * 60 * 60 * 1000;
const SOCIAL_EXCHANGE_TTL = 5 * 60 * 1000;
const issuers = new Map([['google', 'https://accounts.google.com'], ['apple', 'https://appleid.apple.com']]);
const userIdPattern = /^u-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const tokenPattern = /^rig_social_[A-Za-z0-9_-]{43}$/;
const digest = value => sitesDigest(new TextEncoder().encode(value));

function randomToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return 'rig_social_' + btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').slice(0, 43);
}

function validSiteAndTime(siteId, now) {
  return typeof siteId === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(siteId) &&
    Number.isSafeInteger(now) && now >= 0 && Number.isSafeInteger(now + SOCIAL_SESSION_TTL);
}

export async function consumeSocialExchange(db, {siteId, state, now=Date.now()}={}) {
  if (!validSiteAndTime(siteId, now) || typeof state !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(state)) return false;
  // Reuse the signed-bridge nonce ledger with a separate digest domain. Its
  // atomic uniqueness constraint makes a copied completion cookie one-use.
  const nonce=(await digest(JSON.stringify(['rig-social-exchange-v1',siteId,state]))).slice(0,32);
  const inserted=await db.prepare(`INSERT INTO rig_sites_bridge_nonces(site_id,nonce,expires_at) VALUES(?,?,?)
    ON CONFLICT(site_id,nonce) DO NOTHING RETURNING nonce`).bind(siteId,nonce,now+SOCIAL_EXCHANGE_TTL).first();
  return inserted?.nonce===nonce;
}

// The pinned owner and reviewer are deployment settings, never browser input.
// Missing policy cannot silently authorize social sign-in for a privileged user.
function validProtectedIds(ids) {
  return Array.isArray(ids) && ids.length > 0 && ids.length <= 16 &&
    ids.every(id => typeof id === 'string' && userIdPattern.test(id));
}

const identityJoin = `
 FROM rig_social_identities p
 JOIN rig_sites_identities i ON i.site_id=p.site_id AND i.subject_hash=p.subject_hash
 JOIN rig_production_tenant t ON t.site_id=i.site_id AND t.id=1 AND t.mode='live'`;

export async function beginSocialSession(db, {siteId, provider, issuer, subject, linkSubjectHash, protectedUserIds, pilotUserId, now=Date.now()}={}) {
  if (!validSiteAndTime(siteId, now) || !validProtectedIds(protectedUserIds) ||
      (pilotUserId!==undefined && (!userIdPattern.test(pilotUserId) || protectedUserIds.includes(pilotUserId) || provider!=='google')) ||
      !issuers.has(provider) || issuer !== issuers.get(provider) ||
      typeof subject !== 'string' || !/^[!-~]{1,255}$/.test(subject) ||
      (linkSubjectHash !== undefined && (typeof linkSubjectHash !== 'string' || !/^[a-f0-9]{64}$/.test(linkSubjectHash)))) return null;

  const providerHash = await digest(JSON.stringify(['rig-social-identity-v1', siteId, provider, issuer, subject]));
  const key = [siteId, provider, providerHash];
  const exclude = protectedUserIds.map(() => '?').join(',');
  const statements = [];
  let candidateHash = linkSubjectHash;
  let candidateUser;
  if (linkSubjectHash !== undefined) {
    const target = await db.prepare('SELECT user_id FROM rig_sites_identities WHERE site_id=? AND subject_hash=?')
      .bind(siteId, linkSubjectHash).first();
    if (!target || !userIdPattern.test(target.user_id) || protectedUserIds.includes(target.user_id) ||
        (pilotUserId!==undefined && target.user_id!==pilotUserId) ||
        linkSubjectHash === await playReviewSubject(target.user_id)) return null;
    candidateUser = target.user_id;
  } else if (!pilotUserId) {
    // Only the first sign-in creates a canonical identity. All competing sign-ins
    // read the winning alias in the same serialized D1 batch.
    candidateHash = await digest(randomToken());
    candidateUser = 'u-' + crypto.randomUUID();
    statements.push(db.prepare(`INSERT INTO rig_sites_identities(site_id,subject_hash,user_id,created_at)
      SELECT ?,?,?,? WHERE EXISTS(SELECT 1 FROM rig_production_tenant WHERE id=1 AND mode='live' AND site_id=?)
      AND NOT EXISTS(SELECT 1 FROM rig_social_identities WHERE site_id=? AND provider=? AND provider_subject_hash=?)`)
      .bind(siteId, candidateHash, candidateUser, now, siteId, ...key));
  }
  // A signed-out pilot may only use a Google alias the tester has already
  // linked with a passkey. Do not create a canonical identity or an alias.
  if (candidateUser) statements.push(db.prepare(`INSERT INTO rig_social_identities(site_id,provider,provider_subject_hash,subject_hash,created_at)
    SELECT i.site_id,?,?,i.subject_hash,? FROM rig_sites_identities i
    JOIN rig_production_tenant t ON t.site_id=i.site_id AND t.id=1 AND t.mode='live'
    WHERE i.site_id=? AND i.subject_hash=? AND i.user_id=? AND i.user_id NOT IN (${exclude})
    ON CONFLICT DO NOTHING`)
    .bind(provider, providerHash, now, siteId, candidateHash, candidateUser, ...protectedUserIds));

  if (linkSubjectHash !== undefined) {
    // Binding a sign-in method authorizes only that change. The caller retains
    // its existing session; this path cannot issue another reusable credential.
    statements.push(db.prepare(`SELECT i.subject_hash,i.user_id ${identityJoin}
      WHERE p.site_id=? AND p.provider=? AND p.provider_subject_hash=? AND i.subject_hash=? AND i.user_id=?`)
      .bind(...key,linkSubjectHash,candidateUser));
    const results = await db.batch(statements);
    const row = results.at(-1).results[0];
    return row ? {linked:true,subjectHash:row.subject_hash,userId:row.user_id} : null;
  }

  const token = randomToken();
  const tokenHash = await digest(token);
  const expiresAt = now + SOCIAL_SESSION_TTL;
  statements.push(db.prepare(`DELETE FROM rig_social_sessions WHERE token_hash IN
    (SELECT token_hash FROM rig_social_sessions WHERE site_id=? AND expires_at<=? ORDER BY expires_at LIMIT 32)`).bind(siteId, now));
  statements.push(db.prepare(`INSERT INTO rig_social_sessions(token_hash,site_id,provider,provider_subject_hash,created_at,expires_at)
    SELECT ?,p.site_id,p.provider,p.provider_subject_hash,?,? ${identityJoin}
    WHERE p.site_id=? AND p.provider=? AND p.provider_subject_hash=? AND i.user_id NOT IN (${exclude})
      AND (? IS NULL OR i.user_id=?)`)
    .bind(tokenHash, now, expiresAt, ...key, ...protectedUserIds,pilotUserId??null,pilotUserId??null));
  statements.push(db.prepare(`SELECT i.subject_hash,i.user_id ${identityJoin}
    JOIN rig_social_sessions s USING(site_id,provider,provider_subject_hash) WHERE s.token_hash=? AND p.site_id=?`)
    .bind(tokenHash, siteId));
  const result = await db.batch(statements);
  const row = result.at(-1).results[0];
  return row ? {token, expiresAt, subjectHash:row.subject_hash, userId:row.user_id} : null;
}

export async function resolveSocialSession(db, {siteId, token, protectedUserIds, pilotUserId, now=Date.now()}={}) {
  if (!validSiteAndTime(siteId, now) || !validProtectedIds(protectedUserIds) ||
      typeof token !== 'string' || !tokenPattern.test(token)) return null;
  const row = await db.prepare(`SELECT i.user_id,i.subject_hash,s.provider,s.expires_at ${identityJoin}
    JOIN rig_social_sessions s USING(site_id,provider,provider_subject_hash)
    WHERE s.token_hash=? AND p.site_id=? AND s.created_at<=? AND s.expires_at>?`)
    .bind(await digest(token), siteId, now, now).first();
  if (!row || !userIdPattern.test(row.user_id) || protectedUserIds.includes(row.user_id) ||
      (pilotUserId!==undefined && (row.user_id!==pilotUserId || row.provider!=='google')) ||
      row.subject_hash === await playReviewSubject(row.user_id)) return null;
  return {expiresAt:row.expires_at, subjectHash:row.subject_hash, userId:row.user_id};
}

export async function revokeSocialSession(db, {siteId, token, protectedUserIds, now=Date.now()}={}) {
  if (!validSiteAndTime(siteId, now) || typeof token !== 'string' || !tokenPattern.test(token)) return null;
  const hash=await digest(token);
  // Find the owner and remove this token in the same transaction. An expired,
  // replayed or foreign token must never select a browser draft for cleanup.
  const [owner,removed]=await db.batch([
    db.prepare(`SELECT i.user_id,i.subject_hash ${identityJoin}
      JOIN rig_social_sessions s USING(site_id,provider,provider_subject_hash)
      WHERE s.token_hash=? AND s.site_id=? AND s.created_at<=? AND s.expires_at>?`).bind(hash,siteId,now,now),
    db.prepare('DELETE FROM rig_social_sessions WHERE site_id=? AND token_hash=?').bind(siteId,hash)
  ]);
  const row=owner.results[0];
  if (removed.meta.changes!==1 || !row || !userIdPattern.test(row.user_id) ||
      !validProtectedIds(protectedUserIds) || protectedUserIds.includes(row.user_id) ||
      row.subject_hash===await playReviewSubject(row.user_id)) return null;
  return row.user_id;
}
