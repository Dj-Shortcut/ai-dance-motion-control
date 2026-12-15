// Only used by check-signin.mjs. Real RIG transport, signature checks,
// asset handling and fixed quote logic. The media binding, leases, ledger
// and approval store are local fixtures. There is deliberately no job API.
import assert from 'node:assert/strict';
import {randomBytes, randomUUID} from 'node:crypto';
import {authenticateSitesBridge} from '../../web/sites-bridge-auth.mjs';
import {sitesDigest} from '../../web/sites-bridge-protocol.mjs';
import {createAssets} from '../../web/assets.mjs';
import {createGenerationHandler} from '../../web/generation.mjs';
import {FIXED_PRODUCTS, FIXED_QUALITIES} from '../../web/fixed-products.mjs';

const bodies = [Buffer.from('ffd8ff01ffd9','hex'), Buffer.from('0000000c6674797069736f6d','hex'),
  Buffer.from('ffd8ff02ffd9','hex')];
const prompt = 'Laat de persoon op mijn foto de bewegingen uit de video natuurlijk nadoen. Behoud het uiterlijk van mijn foto.';
const policy = 'fal-temporary-links-v1';
const config = {
  mode:'live', enabled:true, funding:'credits', currency:'EUR', qualities:FIXED_QUALITIES,
  fixedProducts:Object.fromEntries(FIXED_QUALITIES.map(k=>[k,{
    maxDurationSeconds:FIXED_PRODUCTS[k].maxSeconds,priceCents:FIXED_PRODUCTS[k].priceCents,currency:'EUR',
  }])),
};

export function quoteProbe({db,env,identity}) {
  const {userId,siteId,subjectHash} = identity, origin = 'https://local.rig.invalid';
  const bridge = {
    DB:db,RIG_MODE:'test',RIG_MOLLIE_MODE:'test',RIG_SITES_BRIDGE_ENABLED:'yes',RIG_PUBLIC_ORIGIN:origin,
    RIG_SITES_PROJECT_ID:siteId,RIG_SITES_PRODUCER_ORIGIN:env.RIG_PRODUCTION_SITE_ORIGIN,
    RIG_SITES_BRIDGE_ORIGIN:env.RIG_PRODUCTION_BRIDGE_ORIGIN,RIG_SITES_BRIDGE_KEY:env.RIG_PRODUCTION_SITES_BRIDGE_KEY,
  };
  const leaseFactory = ()=>({acquire:()=>({state:'acquired',token:randomUUID()}),complete:()=>{}});
  async function verify(signed) {
    const result = await authenticateSitesBridge(signed,bridge,{leaseFactory});
    assert.ok(result && result.userId === userId && result.subjectHash === subjectHash,'Invalid signed native request');
    await result.releaseUnused();
    return result.request;
  }

  let count = 0, pending, forbidden = 0;
  const denied = ()=>{forbidden++; throw Error('Forbidden provider, job or payment operation');};
  const files = new Map();
  async function media(request) {
    const {pathname,search} = new URL(request.url);
    assert.ok(request.headers.get('x-rig-user') === userId);
    if (request.method === 'POST' && ['/v1/normalize/image','/v1/normalize/video'].includes(pathname)) {
      const video = files.size === 1;
      assert.equal(pathname,video ? '/v1/normalize/video' : '/v1/normalize/image');
      assert.equal(search,video ? '?durationSeconds=6&startSeconds=0&keepSound=true' : '');
      const bytes = Buffer.from(await request.arrayBuffer());
      assert.deepEqual(bytes,bodies[files.size]);
      const info = {
        id:randomUUID(),ownerId:userId,kind:video?'video':'image',mime:video?'video/mp4':'image/jpeg',
        width:720,height:1280,sha256:await sitesDigest(bytes),size:bytes.length,
        ...(video && {durationSeconds:6,fps:30}),
      };
      files.set(info.id,{info,bytes});
      return Response.json(info);
    }
    if (request.method !== 'GET' || !pathname.startsWith('/v1/assets/')) return denied();
    const {info,bytes} = files.get(pathname.slice('/v1/assets/'.length));
    return new Response(bytes,{headers:{
      'content-type':info.mime,'content-length':String(bytes.length),'x-rig-asset-kind':info.kind,
      'x-rig-sha256':info.sha256,'x-rig-width':String(info.width),'x-rig-height':String(info.height),
      ...(info.kind === 'video' && {'x-rig-duration-seconds':'6','x-rig-fps':'30'}),
    }});
  }
  const authenticate = ()=>({id:userId});
  const assets = createAssets({
    mode:'test',origin,authenticate,media:{fetch:media},mediaSecret:randomBytes(32).toString('hex'),
    limit:()=>true,falKey:'offline',providerFetch:denied,
  });
  const quote = createGenerationHandler({
    mode:'test',trustedOrigin:origin,authenticate,assets:{getOwned:assets.getOwned,uploadOwned:denied},
    falKey:'offline',pricing:{version:'fixture',standard:1,pro:1,
      fixed:Object.fromEntries(FIXED_QUALITIES.map(k=>[k,FIXED_PRODUCTS[k].priceCents]))},
    jobs:{hasKnownSubjectRejection:()=>false,begin:denied,getRecent:denied,getOwned:denied,
      getByIdempotency:denied,authorizeDispatch:denied,markSubmitted:denied,markUnknown:denied,
      markPreparationFailed:denied,claimPoll:denied,releasePoll:denied,markCompleted:denied,markProviderFailed:denied},
    results:{store:denied,read:denied},
    quotes:{getOwned:denied,create:entry=>{
      assert.equal(entry.userId,userId);
      assert.equal(entry.priceCents,FIXED_PRODUCTS[FIXED_QUALITIES[count]].priceCents);
      pending = randomUUID();
      return {id:pending,expiresAt:Date.now()+60_000};
    }},
  },denied);

  async function write(request) {
    const path = new URL(request.url).pathname;
    const quality = FIXED_QUALITIES[count], swap = quality === 'video-swap';
    assert.ok(quality,'Extra quote request');
    if (path === '/api/assets') {
      assert.ok(!pending && files.size < (swap?3:2));
      assert.equal(request.headers.get('content-type'),files.size === 1 ? 'video/mp4' : 'image/jpeg');
      return assets.handle(request);
    }
    if (path === '/api/generation-quotes') {
      assert.ok(!pending && files.size === (swap?3:2));
      const [imageId,videoId,faceId=null] = files.keys();
      assert.deepEqual(await request.clone().json(),{
        imageId,videoId,faceId,angleIds:[],quality,keepSound:true,
        ...(swap ? {prompt:'',transferPolicy:policy} : {prompt,steadyCamera:false}),
      });
      return quote(request);
    }
    // This signed, internal lookup is performed by handleNativeApi automatically.
    // It must not be sent by the Apple client or followed by a generation.
    if (path !== '/api/chatgpt/quote-approvals' || !pending) return denied();
    assert.deepEqual(await request.json(),{quoteId:pending});
    const idempotencyKey = 'rigchatgpt_'+pending;
    pending = undefined;
    files.clear();
    count++;
    return Response.json({approvalToken:randomBytes(32).toString('base64url'),idempotencyKey},{status:201});
  }
  return {verify,write,config,finish(){
    assert.equal(count,3);
    assert.equal(forbidden,0);
    assert.ok(!pending && !files.size);
  }};
}
