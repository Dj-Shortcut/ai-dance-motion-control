import test from 'node:test';
import assert from 'node:assert/strict';
import {socialCookieReady, randomSocialToken, makeSocialTransactionCookie, readSocialTransactionCookie,
  clearSocialTransactionCookie, makeSocialSessionCookie, readSocialSessionCookie, clearSocialSessionCookie} from './social-transaction.mjs';

const env = {RIG_SOCIAL_COOKIE_KEY:'65'.repeat(32)}, origin = 'https://rig.example', now = 5000000;
const authorize = {provider:'apple',phase:'authorize',state:randomSocialToken(),nonce:randomSocialToken(),verifier:randomSocialToken(),
  returnTo:'/native/authorize?' + new URLSearchParams({state:'s'.repeat(100), connection:'x'.repeat(250)}),linkHash:null};
const complete = {...authorize, phase:'complete', linkHash:'af'.repeat(32), code:'opaque-code-available-only-after-callback'};
const pair = cookie => cookie.split(';')[0];
const make = tx => makeSocialTransactionCookie(env,origin,tx,{now});
const read = (header, phase, at=now) => readSocialTransactionCookie(env,origin,header,phase,{now:at});

test('32-byte keys and random flow values are handled independently of provider credentials', () => {
  assert.equal(socialCookieReady({RIG_GOOGLE_CLIENT_SECRET:'a'.repeat(64)}), false);
  assert.equal(socialCookieReady({RIG_SOCIAL_COOKIE_KEY:'00'.repeat(31)}), false);
  assert.equal(socialCookieReady(env), true);
  const random = new Set(Array.from({length:10},()=>randomSocialToken()));
  assert.equal(random.size,10);
  assert.ok([...random].every(text=>/^[A-Za-z0-9_-]{43}$/.test(text)));
});

test('Apple can POST back with its transaction, then only an encrypted, separate completion cookie carries the code', async () => {
  for (const [tx,site] of [[authorize,'None'],[complete,'Lax']]) {
    const result = await make(tx);
    assert.ok(result.startsWith('__Host-rig-social-' + tx.phase + '=v1.'));
    assert.ok(result.endsWith('; Path=/; Max-Age=300; Secure; HttpOnly; SameSite=' + site));
    assert.ok(!result.includes('Domain='));
    for (const field of ['provider','state','nonce','verifier','returnTo','linkHash','code']) {
      if (tx[field]) assert.ok(!result.includes(tx[field]));
    }
    assert.deepEqual(await read('other=abc; '+pair(result)+'; later=xyz',tx.phase),tx);
    assert.equal(await read(pair(result),tx.phase==='complete'?'authorize':'complete'),null);
    assert.notEqual(await make(tx),result);
  }
  assert.match(clearSocialTransactionCookie('authorize'),/Max-Age=0; Secure; HttpOnly; SameSite=None$/);
  assert.match(clearSocialTransactionCookie('complete'),/Max-Age=0; Secure; HttpOnly; SameSite=Lax$/);
});

test('cookies are authenticated for the exact origin, key, phase, version and lifetime', async()=>{
  const header = pair(await make(authorize));
  assert.equal(await readSocialTransactionCookie(env,'https://other.example',header,'authorize',{now}),null);
  assert.equal(await readSocialTransactionCookie({RIG_SOCIAL_COOKIE_KEY:'ba'.repeat(32)},origin,header,'authorize',{now}),null);
  assert.equal(await read(header.replace('=v1.','=v2.'),'authorize'),null);
  assert.equal(await read(header.replace('authorize=','complete='),'complete'),null);
  assert.equal(await read(header.replace(/(=v1\.[^.]+\.)(.)/,(_,prefix,first)=>prefix+(first==='A'?'B':'A')),'authorize'),null);
  assert.deepEqual(await read(header,'authorize',now+299999),authorize);
  assert.equal(await read(header,'authorize',now+300000),null);
  assert.equal(await read(header,'authorize',now-1),null);
});

test('duplicate, oversized, malformed and unrelated cookies cannot be used',async()=>{
  const header=pair(await make(complete));
  for (const invalid of [header+'; '+header,'__Host-rig-social-complete=; '+header,
    '__Host-rig-social-complete =bad; '+header,'__Host-rig-social-complete; '+header,
    'junk='+'x'.repeat(24576)+'; '+header,'a=b;'.repeat(130)+header,header+'\nbad','other='+header]) {
    assert.equal(await read(invalid,'complete'),null);
  }
  await assert.rejects(make({...complete,code:'a'.repeat(3500)}),/too large/);
  await assert.rejects(make({...complete,code:'a'.repeat(4100)}),/Invalid/);
});

test('the cookie accepts a local return path and the expected fields for its phase only',async()=>{
  for(const returnTo of ['//external.example','https://external.example','/../..//external.example','/\\external.example',
    '/new\r\nLocation: elsewhere','/'+'a'.repeat(1025)]) {
    await assert.rejects(make({...authorize,returnTo}));
  }
  for(const extra of [{provider:'new'},{phase:'constructor'},{state:'small'},{nonce:null},
    {verifier:undefined},{linkHash:''},{code:'not-yet'},{unexpected:'field'}]) await assert.rejects(make({...authorize,...extra}));
  await assert.rejects(make({...complete, code:undefined}));
  await assert.rejects(makeSocialTransactionCookie(env,'http://rig.example',authorize));
});

test('session cookie carries only the opaque native-independent token and has a fixed seven-day lifetime',()=>{
  const token='rig_social_'+randomSocialToken();
  const set=makeSocialSessionCookie(token);
  assert.match(set,/^__Host-rig-social-session=rig_social_[A-Za-z0-9_-]{43}; Path=\/; Max-Age=604800; Secure; HttpOnly; SameSite=Lax$/);
  assert.equal(readSocialSessionCookie(pair(set)),token);
  assert.equal(readSocialSessionCookie(pair(set)+'; '+pair(set)),null);
  assert.equal(readSocialSessionCookie(pair(set).replace('rig_social_','rig_native_')),null);
  assert.throws(()=>makeSocialSessionCookie(token+'; Domain=other'));
  assert.equal(readSocialSessionCookie(pair(clearSocialSessionCookie())),null);
});


test('hosted signout receipts bind a single account and local return to the origin for five minutes',async()=>{
  const receipt={phase:'signedOut',userId:'u-aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',returnTo:'/android/'};
  const header=pair(await make(receipt));
  assert.ok(!header.includes(receipt.userId));
  assert.deepEqual(await read(header,'signedOut'),receipt);
  assert.equal(await read(header,'signedOut',now+300000),null);
  assert.equal(await readSocialTransactionCookie(env,'https://another.example',header,'signedOut',{now}),null);
  assert.equal(await read(header.replace('signed-out=','complete='),'complete'),null);
  for(const bad of [{returnTo:'https://another.example'},{userId:'another'},{code:'extra'}])await assert.rejects(make({...receipt,...bad}));
});


test('pilot browser admission is limited to its own cookie, RIG account, site and five-minute window',async()=>{
  const pilot={phase:'pilot',userId:'u-aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'};
  const cookie=await make(pilot);assert.match(cookie,/Max-Age=300; Secure; HttpOnly; SameSite=Lax$/);
  const header=pair(cookie);
  assert.deepEqual(await read(header,'pilot'),pilot);
  assert.equal(await read(header,'pilot',now+300000),null);
  assert.equal(await readSocialTransactionCookie(env,'https://another.example',header,'pilot',{now}),null);
  assert.equal(await read(header.replace('-pilot=','-complete='),'complete'),null);
  for(const input of [{...pilot,userId:'google-id'},{...pilot,provider:'apple'},{...authorize,pilotUserId:pilot.userId}]) await assert.rejects(make(input));
});
