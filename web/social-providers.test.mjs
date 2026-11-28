import test from 'node:test';
import assert from 'node:assert/strict';
import {exportJWK, exportPKCS8, generateKeyPair, jwtVerify, SignJWT} from 'jose';
import {socialAuthorizeUrl, socialExchange, socialProviders} from './social-providers.mjs';

const google = {RIG_GOOGLE_CLIENT_ID:'123-fixture.apps.googleusercontent.com', RIG_GOOGLE_CLIENT_SECRET:'fixture-only'};
const verifier = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
const state = 'fixture-state-'.repeat(3), nonce = 'fixture-nonce-'.repeat(3);
const redirectUri = 'https://rig.example/auth/callback', code = 'fixture-code';
const request = {state, nonce, verifier, redirectUri, code};
const appleKey = await generateKeyPair('ES256', {extractable:true});
const apple = {RIG_APPLE_CLIENT_ID:'dev.example.rig', RIG_APPLE_TEAM_ID:'ABC1234567', RIG_APPLE_KEY_ID:'KID1234567',
  RIG_APPLE_PRIVATE_KEY:await exportPKCS8(appleKey.privateKey)};
const issuers = {google:'https://accounts.google.com', apple:'https://appleid.apple.com'};
const tokens = {google:'https://oauth2.googleapis.com/token', apple:'https://appleid.apple.com/auth/token'};
const keyUris = {google:'https://www.googleapis.com/oauth2/v3/certs', apple:'https://appleid.apple.com/auth/keys'};
const fixtureKeys = await generateKeyPair('RS256', {extractable:true});
const fixtureJwk = {...await exportJWK(fixtureKeys.publicKey), alg:'RS256', kid:'fixture'};

function expectedClaims(provider) {
  const now = Math.floor(Date.now()/1000);
  return {iss:issuers[provider], sub:'Provider.User-Case_005', aud:provider === 'google' ? google.RIG_GOOGLE_CLIENT_ID : apple.RIG_APPLE_CLIENT_ID,
    nonce, iat:now, exp:now + 3600, email:'irrelevant@example.com', access_token:'never returned'};
}
async function sign(claims, key=fixtureKeys.privateKey, alg='RS256') {
  return new SignJWT(claims).setProtectedHeader({alg, kid:'fixture'}).sign(key);
}
function transport(provider, idToken, jwtResponse={keys:[fixtureJwk]}) {
  const seen = [];
  const fetchImpl = async (url, init) => {
    seen.push({url, init});
    if (url === tokens[provider] && init.method === 'POST') return Response.json({id_token:idToken, access_token:'unused', refresh_token:'unused'});
    if (url === keyUris[provider] && init.method === 'GET') return Response.json(jwtResponse);
    throw Error('Unrecognized test network request.');
  };
  return {seen, fetchImpl};
}

test('a provider is offered only with its own full configuration', () => {
  assert.deepEqual(socialProviders({}), []);
  assert.deepEqual(socialProviders(google), ['google']);
  assert.deepEqual(socialProviders(apple), ['apple']);
  assert.deepEqual(socialProviders({...google,...apple}), ['google','apple']);
  for (const id of ['dev..rig','dev.rig-','dev.'+'a'.repeat(252)]) {
    assert.deepEqual(socialProviders({...google,...apple,RIG_APPLE_CLIENT_ID:id}), ['google']);
  }
  for (const name of Object.keys(apple)) assert.deepEqual(socialProviders({...apple, [name]:''}), []);
  for (const name of Object.keys(google)) assert.deepEqual(socialProviders({...google, [name]:''}), []);
});

test('Google asks users to choose an account, requests only identity and uses S256', async () => {
  const url = new URL(await socialAuthorizeUrl('google', google, request));
  assert.equal(url.origin + url.pathname, 'https://accounts.google.com/o/oauth2/v2/auth');
  assert.deepEqual(Object.fromEntries(url.searchParams), {client_id:google.RIG_GOOGLE_CLIENT_ID, redirect_uri:redirectUri,
    response_type:'code', scope:'openid', state, nonce, prompt:'select_account', code_challenge_method:'S256',
    code_challenge:'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM'});
});

test('Apple uses the advertised code and form_post flow and keeps the signing key server-side', async () => {
  const url = new URL(await socialAuthorizeUrl('apple', apple, request));
  assert.equal(url.origin + url.pathname, 'https://appleid.apple.com/auth/authorize');
  assert.deepEqual(Object.fromEntries(url.searchParams), {client_id:apple.RIG_APPLE_CLIENT_ID, redirect_uri:redirectUri,
    response_type:'code', scope:'openid', state, nonce, response_mode:'form_post'});
});

for (const [provider, env] of Object.entries({google,apple})) {
  test(provider + ' exchanges the authorization code once and returns only the verified issuer and opaque subject', async () => {
    const claims = expectedClaims(provider);
    const fixture = transport(provider, await sign(claims));
    const run = () => socialExchange(provider, env, {...request, fetchImpl:fixture.fetchImpl});
    assert.deepEqual(await run(), {issuer:issuers[provider], subject:claims.sub});
    assert.deepEqual(fixture.seen.map(item => item.url), [tokens[provider], keyUris[provider]]);
    assert.equal(fixture.seen[0].init.redirect, 'error');
    assert.equal(fixture.seen[1].init.redirect, 'manual');
    const body = new URLSearchParams(fixture.seen[0].init.body);
    assert.equal(body.get('code'), code);
    assert.equal(body.get('grant_type'), 'authorization_code');
    assert.equal(body.get('redirect_uri'), redirectUri);
    assert.equal(body.get('client_id'), claims.aud);
    if (provider === 'google') {
      assert.equal(body.get('code_verifier'), verifier);
      assert.equal(body.get('client_secret'), google.RIG_GOOGLE_CLIENT_SECRET);
    } else {
      assert.equal(body.has('code_verifier'), false);
      const secret = await jwtVerify(body.get('client_secret'), appleKey.publicKey, {algorithms:['ES256'],
        issuer:apple.RIG_APPLE_TEAM_ID, subject:apple.RIG_APPLE_CLIENT_ID, audience:issuers.apple, maxTokenAge:'1m'});
      assert.equal(secret.protectedHeader.kid, apple.RIG_APPLE_KEY_ID);
      assert.equal(secret.payload.exp - secret.payload.iat, 300);
    }
  });
}

test('Google normalizes its documented issuer alias and requires the right authorized party', async () => {
  const token = await sign({...expectedClaims('google'), iss:'accounts.google.com', azp:google.RIG_GOOGLE_CLIENT_ID});
  const f = transport('google',token);
  assert.deepEqual(await socialExchange('google',google,{...request,fetchImpl:f.fetchImpl}), {issuer:issuers.google,subject:'Provider.User-Case_005'});
});

test('mismatching identity claims, expired assertions, unexpected audiences and untrusted keys are refused', async () => {
  const claims = expectedClaims('google');
  const invalid = [{iss:issuers.apple},{aud:apple.RIG_APPLE_CLIENT_ID},{aud:[claims.aud,'untrusted'],azp:claims.aud},
    {azp:'another-client'},{azp:null},{nonce:'different'}, {sub:''},{sub:'a'.repeat(256)}, {iat:claims.iat + 300},
    {iat:claims.iat - 1200},{iat:claims.iat - 120,exp:claims.iat-60}];
  for (const key of ['iss','aud','nonce','sub','iat','exp']) invalid.push({[key]:undefined});
  const cases=await Promise.all(invalid.map(overrides=>sign({...claims,...overrides})));
  cases.push(await sign(claims, (await generateKeyPair('RS256')).privateKey), await sign(claims, appleKey.privateKey, 'ES256'));
  for (const token of cases) {
    const f = transport('google',token);
    await assert.rejects(socialExchange('google',google,{...request,fetchImpl:f.fetchImpl}), /^Error: Sign-in verification failed\.$/);
  }
});

test('invalid state, verifier, nonce, provider or non-HTTPS callback fail before leaving RIG',async()=>{
  for (const overrides of [{state:'short'},{nonce:''},{verifier:'short'},{redirectUri:'http://rig.example/auth'}]) {
    await assert.rejects(socialAuthorizeUrl('google',google,{...request,...overrides}));
  }
  await assert.rejects(socialAuthorizeUrl('toString',google,request));
});

test('provider errors and redirects cannot expose credentials, codes or returned tokens',async()=>{
  const fetchImpl = async()=>Response.json({error_description:'private provider details'},{status:400});
  await assert.rejects(socialExchange('google', google, {...request,fetchImpl}),/^Error: Sign-in verification failed\.$/);
  const redirects = [];
  const redirectFetch = async(url,init)=>{ redirects.push({url,init}); return Response.redirect('https://untrusted.example/path'); };
  await assert.rejects(socialExchange('google', google, {...request,fetchImpl:redirectFetch}),/^Error: Sign-in verification failed\.$/);
  assert.equal(redirects.length,1);
  assert.equal(redirects[0].init.redirect,'error');
});
