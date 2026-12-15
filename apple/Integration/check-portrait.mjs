// Exercise Apple's encoder against the local RIG image pipeline, without a remote account.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';

const fromWeb = createRequire(new URL('../../web/package.json', import.meta.url));
const {build} = fromWeb('esbuild');
const {Miniflare} = fromWeb('miniflare');
const jpeg = execFileSync(process.argv[2], ['--portrait'], {timeout: 60000});
const secret = randomBytes(32).toString('hex');
const built = await build({stdin:{
  contents:`import media from './cloud-media-service.mjs';
    export default {fetch(req,env){return media.fetch(req,{...env,
      VIDEO_MEDIA:{input(){throw Error('No external video processing')}}})}}`,
  resolveDir:fileURLToPath(new URL('../../web/',import.meta.url)),
}, write:false, bundle:true, format:'esm', platform:'browser'});
const mf = new Miniflare({
  cf:false, modules:true, script:built.outputFiles[0].text, compatibilityDate:'2026-01-01',
  images:{binding:'IMAGE_MEDIA'}, r2Buckets:['BUCKET'],
  bindings:{RIG_MEDIA_SECRET:secret,RIG_MEDIA_SERVICE_ENABLED:'yes'},
  outboundService(){throw Error('External requests disabled')},
});
try {
  const response = await mf.dispatchFetch('https://rig-media.internal/v1/normalize/image',{
    method:'POST', body:jpeg, headers:{authorization:'Bearer '+secret,
      'x-rig-user':'fixture','content-type':'application/octet-stream'},
  });
  assert.equal(response.status,201);
  const {width,height} = await response.json();
  assert.deepEqual([width,height],[456,816]);
  console.log('PASS: portrait from Swift encoder retains 456 x 816 through local RIG media service.');
} finally {
  await mf.dispose();
}
