import test from 'node:test';
import {generateKeyPair,exportPKCS8} from 'jose';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {finishSignout} from './frontend/multiuser/social-signout-cleanup.mjs';
import {randomSocialToken,readSocialSessionCookie} from './social-transaction.mjs';
import {handleSocialLogin,enabledSocialProviders} from './social-login.mjs';

const origin='https://rig-motion-studio.shortcutcomputerguy.chatgpt.site', googleId='123-fixture.apps.googleusercontent.com';
const env={RIG_SOCIAL_LOGIN_ENABLED:'yes',RIG_SITES_PROJECT_ID:'appgprj_6aeec13b50448191b88da670dac8aa98',
  RIG_PRODUCTION_PAYMENTS_ENABLED:'yes',RIG_PRODUCTION_BRIDGE_ORIGIN:'https://rig-api.shortcut-computerguy.workers.dev',RIG_PRODUCTION_SITES_BRIDGE_KEY:'4c'.repeat(32),RIG_SITES_PRODUCER_ORIGIN:origin,RIG_SOCIAL_COOKIE_KEY:'27'.repeat(32),
  RIG_GOOGLE_CLIENT_ID:googleId,RIG_GOOGLE_CLIENT_SECRET:'fixture',RIG_APPLE_CLIENT_ID:'dev.rig.example',
  RIG_APPLE_TEAM_ID:'TEAM123456',RIG_APPLE_KEY_ID:'FICT123456',RIG_APPLE_PRIVATE_KEY:await exportPKCS8((await generateKeyPair('ES256',{extractable:true})).privateKey)};
const account={userId:'u-aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',subjectHash:'a'.repeat(64),authSource:'sites'};
const otherAccount={...account,subjectHash:'b'.repeat(64),userId:'u-bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'};
const token='rig_social_'+randomSocialToken();
const submittedCode='code-test-private';
const native='/native/signin?flow=2&challenge='+randomSocialToken()+'&state='+randomSocialToken();
const claude='/connect/authorize?'+new URLSearchParams({client_id:'test-client',redirect_uri:'https://claude.ai/api/mcp/auth_callback',state:randomSocialToken(),code_challenge:randomSocialToken()});
function fixture({ctx=null,environment=env,storeUnavailable=false,exchangeRejected=false,conflicting=false,contextUnavailable=false,revokeId=null}={}) {
  const cookies=new Map(),calls=[], issued=new Set(),consumed=new Set();
  const f={ctx,calls,cookies,environment, lastAuth:null,
    header(){return [...cookies].map(([k,v])=>k+'='+v).join('; ');},
    async api(path,{method='GET',headers={},form,body,apply=true,cookieHeader,originHeader=method==='POST'?origin:null}={}) {
      const h=new Headers({'accept-language':'en',cookie:cookieHeader??f.header(),...headers});
      if(originHeader!==null)h.set('origin',originHeader);
      if(form!==undefined){body=new URLSearchParams(form).toString();h.set('content-type','application/x-www-form-urlencoded');}
      const req=new Request(new URL(path,origin),{method,headers:h,body});
      const result=await handleSocialLogin(req,environment,{hasHostedLogin:()=>f.ctx?.authSource==='sites',context:async(_req,_env,options)=>{
        if(contextUnavailable)throw Error('Wallet lookup unavailable');
        if(conflicting && options?.allowSocial!==false) throw Error('Conflicting sessions');
        return f.ctx;
      },store:async(action,data,context)=>{
        calls.push({action,data,context});
        if(storeUnavailable)throw Object.assign(Error('Service unavailable.'),{status:503});
        if(action==='link-options')return {publicKey:{challenge:'fixture-challenge'}};
        if(action==='revoke')return {revoked:true,...revokeId&&{userId:revokeId}};
        if(action==='consume-exchange'){
          if(consumed.has(data.state))throw Object.assign(Error('Transaction already used.'),{status:409});
          consumed.add(data.state);return {consumed:true};
        }
        assert.equal(action,'session');
        if(context && data.verification?.id!=='valid-passkey')throw Error('device rejected');
        return {userId:(context??account).userId,subjectHash:(context??account).subjectHash,...(context?{linked:true}:{token})};
      },authorizeUrl:async(provider,_,values)=>{
        f.lastAuth={provider,...values};return 'https://'+(provider==='google'?'accounts.google.com':'appleid.apple.com')+'/?state='+values.state;
      },exchange:async(provider,_,values)=>{
        assert.equal(values.code,submittedCode); assert.equal(values.nonce,f.lastAuth.nonce);
        assert.equal(values.verifier,f.lastAuth.verifier);assert.equal(values.redirectUri,origin+'/auth/callback/'+provider);
        calls.push({action:'provider-exchange'});
        if(exchangeRejected)throw Error('invalid provider code');
        if(issued.has(values.code))throw Error('code already used');
        issued.add(values.code);
        return {issuer:provider==='google'?'https://accounts.google.com':'https://appleid.apple.com',subject:'provider-subject'};
      }});
      if(!result) return null;
      if(apply)for(const value of result.headers.getSetCookie()){
        const pair=value.split(';')[0],equals=pair.indexOf('=');
        const name=pair.slice(0,equals);
        if(value.includes('Max-Age=0;'))cookies.delete(name); else cookies.set(name,pair.slice(equals+1));
      }
      return result;
    },
    start(p,action='start',returnTo='/'){return f.api('/auth/'+action+'/'+p,{method:'POST',form:{return_to:returnTo}});},
    callback(p,overrides={}){
      const args={code:submittedCode,state:f.lastAuth.state,...overrides};
      return p==='google'?f.api('/auth/callback/google?'+new URLSearchParams(args)):f.api('/auth/callback/apple',{method:'POST',form:args,originHeader:'https://appleid.apple.com'});
    },
  };
  return f;
}

test('direct options are gated independently by the server setting, cookie key and credentials',async()=>{
  assert.deepEqual(enabledSocialProviders({...env,RIG_SOCIAL_LOGIN_ENABLED:'no'}),[]);
  for (const key of ['RIG_SOCIAL_COOKIE_KEY','RIG_PRODUCTION_PAYMENTS_ENABLED','RIG_PRODUCTION_BRIDGE_ORIGIN','RIG_PRODUCTION_SITES_BRIDGE_KEY','RIG_SITES_PRODUCER_ORIGIN','RIG_SITES_PROJECT_ID']) {
    assert.deepEqual(enabledSocialProviders({...env,[key]:''}),[]);
  }
  assert.deepEqual(enabledSocialProviders({...env,RIG_APPLE_PRIVATE_KEY:''}),['google']);
  const f=fixture({environment:{...env,RIG_SOCIAL_LOGIN_ENABLED:'no'}});
  assert.equal((await f.api('/auth/signin')).status,404);
  assert.equal(await f.api('/other'),null);
});

test('chooser preserves ChatGPT, translates controls and accepts only original local destinations',async()=>{
  const f=fixture();
  for(const back of [native,claude,'/','/android/']){
    const r=await f.api('/auth/signin?return_to='+encodeURIComponent(back),{headers:{'accept-language':'fr'}});
    assert.equal(r.status,200); assert.equal(r.headers.get('referrer-policy'),'same-origin'); const html=await r.text();assert.match(html,/Se connecter avec ChatGPT/);
    assert.match(html,/Se connecter avec Google/);assert.match(html,/Se connecter avec Apple/);assert.match(html,/Compte → Modes de connexion/);
    assert.ok(html.includes('/signin-with-chatgpt?return_to='+encodeURIComponent(back)));
  }
  for(const back of ['//untrusted.example/x','https://untrusted.example','/unknown','/api/payments/start','/auth/link/google','/native/signin?x=1#bad']){
    assert.equal((await f.api('/auth/signin?return_to='+encodeURIComponent(back))).status,400);
    assert.equal((await f.start('google','start',back)).status,400);
  }
  assert.equal((await f.api('/auth/signin?return_to=/&return_to=/')).status,400);
});

for (const [provider,back] of [['apple',native],['google',claude]]) {
  test(provider+' first sign-in exchanges its code only after the fixed continuation and resumes original consent',async()=>{
    const f=fixture();
    const begin=await f.start(provider,'start',back);
    assert.equal(begin.status,303);assert.ok(f.lastAuth.redirectUri.endsWith('/auth/callback/'+provider));
    const callback=await f.callback(provider);
    assert.equal(callback.status,303);assert.equal(callback.headers.get('location'),'/auth/complete');
    assert.ok(!f.header().includes(submittedCode));assert.deepEqual(f.calls,[]);
    const previous=f.header();
    const finish=await f.api('/auth/complete');
    assert.equal(finish.status,303);assert.equal(finish.headers.get('location'),back);assert.equal(readSocialSessionCookie(f.header()),token);
    assert.deepEqual(f.calls.map(c=>c.action),['consume-exchange','provider-exchange','session']);
    const create=f.calls[2];assert.equal(create.context,null);
    assert.deepEqual(Object.keys(create.data).sort(),['issuer','provider','subject']);
    assert.equal((await f.api('/auth/complete',{cookieHeader:previous})).status,409);
    assert.equal(f.calls.filter(c=>c.action==='provider-exchange').length,1);
    assert.equal(f.calls.filter(c=>c.action==='session').length,1);
  });
}

test('an invalid provider code consumes its exchange ticket before the outbound request',async()=>{
  const f=fixture({exchangeRejected:true});
  await f.start('google');await f.callback('google');
  const completion=f.header();
  assert.equal((await f.api('/auth/complete',{cookieHeader:completion})).status,400);
  assert.equal((await f.api('/auth/complete',{cookieHeader:completion})).status,409);
  assert.equal(f.calls.filter(c=>c.action==='provider-exchange').length,1);
  assert.equal(f.calls.filter(c=>c.action==='session').length,0);
});

test('linking is deliberate, bound to the original signed-in account and requires its fresh device proof',async()=>{
  const f=fixture({ctx:account});
  assert.equal((await f.start('google')).status,409);
  const methods=await f.api('/auth/methods');assert.match(await methods.text(),/Link Google/);
  assert.equal((await f.start('google','link','/auth/methods')).status,303);
  assert.equal((await f.callback('google')).status,303);
  f.ctx=otherAccount;assert.equal((await f.api('/auth/complete')).status,403);
  assert.equal((await f.api('/auth/link-options',{method:'POST'})).status,403);
  f.ctx=null;assert.equal((await f.api('/auth/complete')).status,403);
  f.ctx=account;
  const ask=await f.api('/auth/complete');assert.equal(ask.status,200);assert.match(await ask.text(),/id="rigLinkProof"/);
  assert.deepEqual(f.calls,[]);
  const opts=await f.api('/auth/link-options',{method:'POST'});
  assert.deepEqual(await opts.json(),{publicKey:{challenge:'fixture-challenge'}});
  assert.deepEqual(f.calls[0],{action:'link-options',data:{provider:'google',state:f.lastAuth.state},context:account});
  assert.equal((await f.api('/auth/complete',{method:'POST',form:{verification:'{}'}})).status,403);
  assert.equal((await f.api('/auth/complete',{method:'POST',form:{verification:'x'.repeat(17000)}})).status,403);
  const result=await f.api('/auth/complete',{method:'POST',form:{verification:JSON.stringify({id:'valid-passkey'})}});
  assert.equal(result.status,303);assert.equal(result.headers.get('location'),'/auth/methods');
  assert.ok(!result.headers.getSetCookie().some(c=>c.startsWith('__Host-rig-social-session=')));
  const create=f.calls.at(-1);assert.equal(create.context,account);assert.equal(create.data.state,f.lastAuth.state);assert.deepEqual(create.data.verification,{id:'valid-passkey'});
});

test('wrong state, duplicate code, callback mixup or new session cannot create or link an account',async()=>{
  const f=fixture();
  await f.start('google');
  assert.equal((await f.callback('apple')).status,400);assert.equal((await f.callback('google',{state:randomSocialToken()})).status,400);
  assert.equal((await f.callback('google',{iss:'https://appleid.apple.com'})).status,400);
  assert.equal((await f.api('/auth/callback/google?code=x&code=y&state='+f.lastAuth.state)).status,400);
  assert.deepEqual(f.calls,[]);
  await f.callback('google');f.ctx=account;
  assert.equal((await f.api('/auth/complete')).status,403);assert.deepEqual(f.calls,[]);
});

test('cross-site writes, approval without a session and volunteered account or callback fields are refused',async()=>{
  const f=fixture();
  for(const originHeader of [null,'https://untrusted.example']){
    assert.equal((await f.api('/auth/start/google',{method:'POST',form:{return_to:'/'},originHeader})).status,403);
    assert.equal((await f.api('/auth/signout',{method:'POST',originHeader})).status,403);
  }
  assert.equal((await f.start('apple','link')).status,401);
  assert.equal((await f.api('/auth/start/google',{method:'POST',form:{return_to:'/',userId:account.userId}})).status,400);
  assert.equal((await f.api('/auth/complete',{method:'POST',form:{verification:'{}'}})).status,400);
  assert.deepEqual(f.calls,[]);
});

test('local logout revokes and clears the opaque cookie with a same-origin POST',async()=>{
  const f=fixture({ctx:account});f.cookies.set('__Host-rig-social-session',token);
  assert.equal((await f.api('/auth/signout',{method:'POST',originHeader:'https://elsewhere.example'})).status,403);
  assert.equal(readSocialSessionCookie(f.header()),token);
  const confirmation=await f.api('/auth/signout?return_to=%2Fandroid%2F');assert.equal(confirmation.status,200);
  assert.match(await confirmation.text(),/name="return_to" value="\/android\/"/);
  assert.equal(readSocialSessionCookie(f.header()),token);
  const r=await f.api('/auth/signout',{method:'POST',form:{return_to:'/android/'}});
  assert.equal(r.headers.get('location'),'/signout-with-chatgpt?return_to=%2Fandroid%2F');
  assert.equal(r.status,303);assert.equal(readSocialSessionCookie(f.header()),null);
  assert.deepEqual(f.calls,[{action:'revoke',data:{token},context:null}]);
});

test('backend outages remain temporary and never become an invalid credential message',async()=>{
  const f=fixture({storeUnavailable:true});
  await f.start('google');await f.callback('google');
  const finish=await f.api('/auth/complete');
  assert.equal(finish.status,503);assert.match(await finish.text(),/temporarily unavailable/);
  assert.equal(readSocialSessionCookie(f.header()),null);
});

test('conflicting local and hosted identities can both be signed out while preserving the Play entry',async()=>{
  const f=fixture({ctx:account,conflicting:true});f.cookies.set('__Host-rig-social-session',token);
  assert.equal((await f.api('/auth/methods')).status,503);
  const clear=await f.api('/auth/signout',{method:'POST',form:{return_to:'/android/'}});
  assert.equal(clear.status,303);assert.equal(clear.headers.get('location'),'/signout-with-chatgpt?return_to=%2Fandroid%2F');
  assert.equal(readSocialSessionCookie(f.header()),null);
  assert.deepEqual(f.calls.map(c=>c.action),['revoke']);
});

test('a transient revocation failure preserves the token and an actionable retry, including after the feature is disabled',async()=>{
  const unavailable=fixture({storeUnavailable:true,environment:{...env,RIG_SOCIAL_LOGIN_ENABLED:'no'}});
  unavailable.cookies.set('__Host-rig-social-session',token);
  const r=await unavailable.api('/auth/signout',{method:'POST',form:{return_to:'/android/'}});
  assert.equal(r.status,503);assert.equal(readSocialSessionCookie(unavailable.header()),token);
  assert.deepEqual(r.headers.getSetCookie(),[]);
  const html=await r.text();assert.match(html,/action="\/auth\/signout"/);assert.match(html,/name="return_to" value="\/android\/"/);
  const recovered=fixture({environment:{...env,RIG_SOCIAL_LOGIN_ENABLED:'no'}});
  recovered.cookies.set('__Host-rig-social-session',token);
  assert.equal((await recovered.api('/auth/signout',{method:'POST',form:{return_to:'/android/'}})).status,303);
  assert.equal(readSocialSessionCookie(recovered.header()),null);
});

test('a wallet outage cannot block hosted logout or revocation of a still-valid mixed login after direct sign-in was switched off',async()=>{
  for(const localToken of [false,true]){
    const f=fixture({ctx:account,contextUnavailable:true,environment:{...env,RIG_SOCIAL_LOGIN_ENABLED:'no'}});
    if(localToken)f.cookies.set('__Host-rig-social-session',token);
    const result=await f.api('/auth/signout',{method:'POST',form:{return_to:'/android/'}});
    assert.equal(result.status,303);assert.equal(result.headers.get('location'),'/signout-with-chatgpt?return_to=%2Fandroid%2F');
    assert.deepEqual(f.calls.map(c=>c.action),localToken?['revoke']:[]);assert.equal(readSocialSessionCookie(f.header()),null);
  }
});


test('confirmed signout from Studio or sign-in methods removes only the revoked account trial and preserves owned jobs',async()=>{
  for (const [entry,back] of [['/auth/signout?return_to=%2Fandroid%2F','/android/'],['/auth/methods','/']]) {
    const f=fixture({ctx:{...account,authSource:'social'},revokeId:account.userId});
    f.cookies.set('__Host-rig-social-session',token);
    const first=await f.api(entry);
    const dom=new JSDOM(await first.text(),{url:origin+entry});
    try {
      const form=dom.window.document.querySelector('form[action="/auth/signout"]');
      const values=Object.fromEntries(new dom.window.FormData(form));
      assert.equal(values.return_to,back);
      const key=id=>'rig-user:'+id+':rig-trial-continuation:v1';
      const jobs='rig-user:'+account.userId+':rig-generation-job';
      const stores=[dom.window.localStorage,dom.window.sessionStorage];
      for(const store of stores) {
        store.setItem(key(account.userId),'mine');store.setItem(key(otherAccount.userId),'theirs');store.setItem(jobs,'owned job');
      }
      let next=null;
      const browser={document:dom.window.document,localStorage:stores[0],sessionStorage:stores[1],location:{replace:url=>{next=url;}}};
      finishSignout(browser);
      assert.equal(next,null);
      assert.equal(stores[0].getItem(key(account.userId)),'mine');
      const response=await f.api('/auth/signout',{method:'POST',form:values});
      assert.equal(response.status,200);
      const done=new JSDOM(await response.text(),{url:origin+'/auth/signout'});
      try {
        assert.ok(done.window.document.querySelector('script[src="/auth/signout-cleanup.js"]'));
        finishSignout({...browser,document:done.window.document});
        assert.equal(next,origin+back);
      } finally {done.window.close();}
      for(const store of stores) {
        assert.equal(store.getItem(key(account.userId)),null);
        assert.equal(store.getItem(key(otherAccount.userId)),'theirs');
        assert.equal(store.getItem(jobs),'owned job');
      }
    } finally {dom.window.close();}
  }
});

test('failure, unrecognized tokens, conflict and caller-supplied identities never select a trial for cleanup',async()=>{
  const form={return_to:'/',cleanup:'trial'};
  for(const [f,payload,status] of [
    [fixture({storeUnavailable:true}),form,503],
    [fixture(),form,303],
    [fixture({ctx:account,revokeId:otherAccount.userId,conflicting:true}),form,303],
    [fixture({ctx:account,contextUnavailable:true}),form,303],
    [fixture({revokeId:account.userId}),{...form,userId:otherAccount.userId},400]
  ]){
    f.cookies.set('__Host-rig-social-session',token);
    const response=await f.api('/auth/signout',{method:'POST',form:payload});
    assert.equal(response.status,status);
    assert.doesNotMatch(await response.text(),/id="rigSignedOut"|signout-cleanup/);
    assert.equal(f.cookies.has('__Host-rig-social-signed-out'),false);
  }
});

test('hosted draft cleanup waits for the provider signout with an authenticated receipt and a signed-out browser',async()=>{
  for(const stillSignedIn of [true,false]){
    const f=fixture({ctx:account});
    const confirmed=await f.api('/auth/signout',{method:'POST',form:{return_to:'/android/',cleanup:'trial'}});
    assert.equal(confirmed.status,303);
    assert.equal(confirmed.headers.get('location'),'/signout-with-chatgpt?return_to=%2Fauth%2Fsigned-out');
    assert.ok(!f.header().includes(account.userId));
    if(!stillSignedIn)f.ctx=null;
    const final=await f.api('/auth/signed-out');
    assert.equal(final.status,stillSignedIn?303:200);
    const html=await final.text();
    if(stillSignedIn)assert.doesNotMatch(html,/rigSignedOut/);
    else assert.ok(html.includes('data-user-id="'+account.userId+'" href="/android/"'));
    assert.equal((await f.api('/auth/signed-out')).status,303);
  }
});


test('pilot policy keeps public choices empty, requires one normal RIG id and ignores unused Apple credentials',async()=>{
  const pilot={...env,RIG_SOCIAL_LOGIN_ENABLED:'pilot',RIG_SOCIAL_PILOT_USER_ID:account.userId};
  assert.deepEqual(enabledSocialProviders(pilot),[]);
  assert.deepEqual(enabledSocialProviders(pilot,{allowPilot:true}),['google']);
  for(const settings of [{RIG_SOCIAL_LOGIN_ENABLED:'yes'},{RIG_SOCIAL_LOGIN_ENABLED:'no'},{RIG_SOCIAL_PILOT_USER_ID:''},
    {RIG_SOCIAL_PILOT_USER_ID:'not-a-customer'},{RIG_GOOGLE_CLIENT_ID:''},{RIG_SOCIAL_COOKIE_KEY:''}]){
    assert.deepEqual(enabledSocialProviders({...pilot,...settings},{allowPilot:true}),[]);
  }
  const f=fixture({ctx:account,environment:pilot});
  assert.equal((await f.start('google','link','/auth/methods')).status,303);
  f.environment.RIG_SOCIAL_PILOT_USER_ID=otherAccount.userId;
  assert.equal((await f.callback('google')).status,400);
  assert.deepEqual(f.calls,[]);
});

test('public sign-in never offers first-device pilot registration, even with a mismatched connector flag',async()=>{
  for (const connectorMode of ['yes','pilot','no']) {
    const f=fixture({ctx:account,environment:{...env,RIG_CONNECTOR_ENABLED:connectorMode}});
    assert.equal((await f.api('/auth/device')).status,404);
    const methods=await f.api('/auth/methods');
    assert.equal(methods.status,200);
    assert.doesNotMatch(await methods.text(),/href="\/auth\/device"/);
  }
});
