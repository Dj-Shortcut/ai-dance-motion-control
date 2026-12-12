import test from 'node:test';
import assert from 'node:assert/strict';
import {handlePublicSite,APP_ORIGIN} from './public-site-worker.mjs';

const get=(path,fetcher,method='GET')=>handlePublicSite(new Request('https://rig.leaderbot.live'+path,{method}),fetcher);
const upstream=(body,init={})=>async()=>new Response(body,{status:200,headers:{'content-type':'text/html; charset=utf-8','set-cookie':'__cf_bm=x'},...init});

test('the start page is public and shows prices, contact and legal links',async()=>{
 const response=await get('/');assert.equal(response.status,200);const html=await response.text();
 for(const text of ['€ 5,00','€ 10,00','€ 25,00','info@andyarijs.dev','1040.495.145','/voorwaarden','/privacy','/hulp','/bedrijfsgegevens',APP_ORIGIN])assert.ok(html.includes(text),text);
 const copy=html.replace(/<[^>]+>/g,'');
 assert.match(copy,/Op je foto met Standaard kost 1 video/);
 assert.match(copy,/Op je foto met Pro en In de video kosten elk 2 video's/);
 assert.match(copy,/Kies Op je foto of In de video en selecteer een fragment/);
 assert.doesNotMatch(copy,/per seconde|12,00|beschrijf kort|filter/i);
 for(const [count,price] of [[2,5],[4,10],[10,25]]) {
  assert.ok(html.includes(`<td>${count} video's</td><td>€ ${price},00</td>`));
 }
 assert.equal(response.headers.get('x-frame-options'),'DENY');
});

test('legal pages come from the existing RIG website without its cookies',async()=>{
 let asked=null;const response=await get('/voorwaarden/',async url=>{asked=url;return upstream('<html><head><title>Verkoopvoorwaarden</title></head><body>terms</body></html>')()});
 assert.equal(asked,APP_ORIGIN+'/voorwaarden');assert.equal(response.status,200);assert.equal(response.headers.get('set-cookie'),null);
 const html=await response.text();assert.match(html,/terms/);assert.match(html,/rel="canonical" href="https:\/\/rig.leaderbot.live\/voorwaarden"/);
});

test('an unavailable upstream page is reported, never replaced by other content',async()=>{
 assert.equal((await get('/privacy',async()=>new Response('x',{status:500}))).status,503);
 assert.equal((await get('/privacy',async()=>{throw Error('down')})).status,503);
});

test('account actions and the app stay on the RIG origin; other paths and methods are refused',async()=>{
 const deletion=await get('/account/verwijderen');assert.equal(deletion.status,302);assert.equal(deletion.headers.get('location'),APP_ORIGIN+'/account/verwijderen');
 assert.equal((await get('/app')).headers.get('location'),APP_ORIGIN+'/');
 assert.equal((await get('/api/payments/webhook')).status,404);assert.equal((await get('/admin')).status,404);
 assert.equal((await handlePublicSite(new Request('https://rig.leaderbot.live/',{method:'POST',body:'x'}))).status,405);
 const head=await get('/',undefined,'HEAD');assert.equal(head.status,200);assert.equal(await head.text(),'');
});

test('plain http is sent to https',async()=>{
 const response=await handlePublicSite(new Request('http://rig.leaderbot.live/privacy'));assert.equal(response.status,301);assert.equal(response.headers.get('location'),'https://rig.leaderbot.live/privacy');
});

test('a known language is passed on to the legal page; anything else is dropped',async()=>{
 const asked=[];const fetcher=async url=>{asked.push(url);return upstream('<html><head></head><body>x</body></html>')()};
 await get('/privacy?lang=en',fetcher);await get('/privacy?lang=xx&a=1',fetcher);
 assert.deepEqual(asked,[APP_ORIGIN+'/privacy?lang=en',APP_ORIGIN+'/privacy']);
});
