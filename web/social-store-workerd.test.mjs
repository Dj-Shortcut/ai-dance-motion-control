import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {Miniflare} from 'miniflare';
import {beginSocialSession,consumeSocialExchange,resolveSocialSession,revokeSocialSession,SOCIAL_SESSION_TTL} from './social-store.mjs';
import {playReviewSubject} from './native-play-review.mjs';

const siteId = 'appgprj_6aeec13b50448191b88da670dac8aa98';
const owner = 'u-' + crypto.randomUUID();
const reviewer = 'u-' + crypto.randomUUID();
const now = 1700000000000;
const policy = {siteId, protectedUserIds:[owner,reviewer], now};
const google = {...policy, provider:'google',issuer:'https://accounts.google.com',subject:'google-user-41'};
const apple = {...policy, provider:'apple',issuer:'https://appleid.apple.com',subject:google.subject};

async function fixture(t) {
  const mf = new Miniflare({cf:false, modules:true, script:'export default {fetch(){return new Response()}}',
    compatibilityDate:'2026-01-01',d1Databases:{DB:'social-store-test'}});
  t.after(() => mf.dispose());
  const db = await mf.getD1Database('DB');
  for (const file of ['production-schema.sql','production-migrations/0030_social_signin.sql']) {
    const sql = (await readFile(new URL(file,import.meta.url),'utf8')).replace(/^\s*--.*$/gm,'');
    for (const statement of sql.split(';').map(text => text.trim()).filter(Boolean)) await db.prepare(statement).run();
  }
  await db.prepare('INSERT INTO rig_production_tenant VALUES(1,?,?,?,?,?,?,?)')
    .bind('social-test','live',siteId,'https://site.example','https://relay.example','pfl_FIXTURE','https://relay.example/webhook').run();
  return db;
}
async function seed(db,subjectHash,user='u-'+crypto.randomUUID()) {
  await db.prepare('INSERT INTO rig_sites_identities VALUES(?,?,?,?)').bind(siteId,subjectHash,user,now).run();
  return user;
}

test('each OAuth exchange state is consumed once while a fresh state remains available',async t => {
  const db=await fixture(t), state='s'.repeat(43), fresh='t'.repeat(43);
  const competing=await Promise.all([
    consumeSocialExchange(db,{siteId,state,now}),consumeSocialExchange(db,{siteId,state,now})
  ]);
  assert.equal(competing.filter(Boolean).length,1);
  assert.equal(await consumeSocialExchange(db,{siteId,state,now}),false);
  assert.equal(await consumeSocialExchange(db,{siteId,state:fresh,now}),true);
  assert.equal(await consumeSocialExchange(db,{siteId,state:'short',now}),false);
  const rows=(await db.prepare('SELECT nonce,expires_at FROM rig_sites_bridge_nonces ORDER BY nonce').all()).results;
  assert.equal(rows.length,2);assert.ok(rows.every(row=>row.nonce.length===32 && row.expires_at===now+5*60*1000));
  assert.ok(rows.every(row=>row.nonce!==state && row.nonce!==fresh));
});

test('simultaneous first sign-ins share one canonical identity and each gets its own revocable opaque session',async t => {
  const db = await fixture(t);
  const [a,b] = await Promise.all([beginSocialSession(db,google),beginSocialSession(db,google)]);
  assert.match(a.userId,/^u-/);
  assert.equal(a.userId,b.userId); assert.equal(a.subjectHash,b.subjectHash); assert.notEqual(a.token,b.token);
  assert.equal(await db.prepare('SELECT COUNT(*) FROM rig_sites_identities').first('COUNT(*)'),1);
  const stored = JSON.stringify([...(await db.prepare('SELECT * FROM rig_social_identities').all()).results,
    ...(await db.prepare('SELECT * FROM rig_social_sessions').all()).results]);
  for (const privateValue of [a.token,b.token,google.subject,google.issuer]) assert.ok(!stored.includes(privateValue));
  assert.deepEqual(await resolveSocialSession(db,{...policy,token:a.token}),
    {userId:a.userId,subjectHash:a.subjectHash,expiresAt:now+SOCIAL_SESSION_TTL});
  assert.equal(await resolveSocialSession(db,{...policy,token:a.token,siteId:'another-site'}),null);
  assert.equal(await revokeSocialSession(db,{...policy,token:a.token,siteId:'another-site'}),null);
  assert.equal(await revokeSocialSession(db,{...policy,token:a.token}),a.userId);
  assert.equal(await resolveSocialSession(db,{...policy,token:a.token}),null);
  assert.ok(await resolveSocialSession(db,{...policy,token:b.token,now:b.expiresAt-1}));
  assert.equal(await resolveSocialSession(db,{...policy,token:b.token,now:b.expiresAt}),null);
  assert.equal(await resolveSocialSession(db,{...policy,token:b.token,now:now-1}),null);

  assert.equal(await beginSocialSession(db,{...google,subject:'second-google-login',linkSubjectHash:a.subjectHash}),null);
  const separate = await beginSocialSession(db,apple);
  assert.notEqual(separate.userId,a.userId);
  assert.notEqual((await beginSocialSession(db,{...google,subject:'another-user'})).userId,a.userId);
  assert.equal(await beginSocialSession(db,{...google,issuer:apple.issuer}),null);
  assert.equal(await beginSocialSession(db,{...google,siteId:'another-site'}),null);
});

test('linking requires the existing user and conflicting simultaneous links never merge or move an account',async t => {
  const db = await fixture(t);
  const hashes = ['a'.repeat(64),'b'.repeat(64)];
  const users = [await seed(db,hashes[0]), await seed(db,hashes[1])];
  const results = await Promise.all(hashes.map(linkSubjectHash => beginSocialSession(db,{...google,linkSubjectHash})));
  const wins = results.filter(Boolean);
  assert.equal(wins.length,1);
  const existing = wins[0];
  assert.deepEqual(existing,{linked:true,userId:users[hashes.indexOf(existing.subjectHash)],subjectHash:existing.subjectHash});
  assert.equal(await db.prepare('SELECT COUNT(*) FROM rig_social_sessions').first('COUNT(*)'),0);
  assert.equal((await beginSocialSession(db,google)).userId,existing.userId);
  const signed = await beginSocialSession(db,google);
  assert.deepEqual(await beginSocialSession(db,{...apple,linkSubjectHash:existing.subjectHash}),existing);
  assert.equal(await beginSocialSession(db,{...apple,subject:'second-apple-account',linkSubjectHash:existing.subjectHash}),null);
  assert.equal((await resolveSocialSession(db,{...policy,token:signed.token})).userId,existing.userId);
  const otherHash = hashes.find(hash => hash !== existing.subjectHash);
  assert.equal(await beginSocialSession(db,{...google,linkSubjectHash:otherHash}),null);
  assert.equal(await beginSocialSession(db,{...google,linkSubjectHash:'0'.repeat(64)}),null);
  assert.equal(await db.prepare('SELECT COUNT(*) FROM rig_sites_identities').first('COUNT(*)'),2);
  assert.equal(await db.prepare('SELECT COUNT(*) FROM rig_social_sessions').first('COUNT(*)'),2);
});

test('forbids privileged and store-review accounts, fails closed without policy and checks role changes on each session read',async t => {
  const db = await fixture(t);
  await seed(db,'a'.repeat(64),owner);
  const reviewerHash = await playReviewSubject(reviewer);
  await seed(db,reviewerHash,reviewer);
  for (const proof of [{linkSubjectHash:'a'.repeat(64)}, {linkSubjectHash:reviewerHash},
      {protectedUserIds:[owner],linkSubjectHash:reviewerHash}, {protectedUserIds:undefined}, {protectedUserIds:[]}]) {
    assert.equal(await beginSocialSession(db,{...google,...proof}),null);
  }
  const fresh = await beginSocialSession(db,google);
  const promoted = [...policy.protectedUserIds,fresh.userId];
  assert.equal(await resolveSocialSession(db,{...policy,protectedUserIds:promoted,token:fresh.token}),null);
  assert.equal(await beginSocialSession(db,{...google,protectedUserIds:promoted}),null);
  assert.equal(await db.prepare('SELECT COUNT(*) FROM rig_social_sessions').first('COUNT(*)'),1);
  assert.equal(await revokeSocialSession(db,{...policy,token:fresh.token,protectedUserIds:promoted}),null);
  assert.equal(await resolveSocialSession(db,{...policy,token:fresh.token}),null);
});

test('a failed session write rolls back both the identity and its alias',async t => {
  const db = await fixture(t);
  await db.prepare("CREATE TRIGGER fixture_stop BEFORE INSERT ON rig_social_sessions BEGIN SELECT RAISE(ABORT,'injected fixture failure'); END").run();
  await assert.rejects(beginSocialSession(db,google));
  for (const table of ['rig_sites_identities','rig_social_identities','rig_social_sessions']) {
    assert.equal(await db.prepare('SELECT COUNT(*) FROM '+table).first('COUNT(*)'),0);
  }
});
