import {WorkerEntrypoint} from 'cloudflare:workers';
import {createGooglePlayLicenseTestHarness} from './google-play-license-harness.mjs';
import {sitesGooglePlayPath} from './sites-bridge-protocol.mjs';

const harnesses = new WeakMap();
const paymentBindings = [
  'RIG_GOOGLE_PLAY_PROCESSING_ENABLED', 'RIG_GOOGLE_PLAY_SALES_ENABLED',
  'RIG_GOOGLE_PLAY_PRICES', 'RIG_PRODUCTION_SITE_ID',
  'GOOGLE_PLAY_SERVICE_ACCOUNT_JSON', 'RIG_GOOGLE_PLAY_ACCOUNT_HMAC_KEY',
  'RIG_GOOGLE_PLAY_TOKEN_KEY_ID', 'RIG_GOOGLE_PLAY_TOKEN_KEYS_JSON',
];

function harnessFor(env) {
  if (harnesses.has(env)) return harnesses.get(env);
  // The harness consults these bindings only after checking the user, realm,
  // expiring test policy and route. No live database or other provider is passed.
  const providerEnv = {};
  for (const name of paymentBindings) {
    Object.defineProperty(providerEnv, name, {enumerable: true, get: () => env[name]});
  }
  const harness = createGooglePlayLicenseTestHarness({
    testDB: env.RIG_PLAY_TEST_DB,
    testDatabaseId: env.RIG_PLAY_TEST_DB_ID,
    productionDatabaseId: env.RIG_PLAY_PRODUCTION_DB_ID,
    allowedUserIds: [env.RIG_PLAY_TEST_USER_ID],
    providerEnv,
    network: fetch,
  });
  harnesses.set(env, harness);
  return harness;
}

function errorResponse(status, error) {
  return Response.json({error}, {status, headers: {'cache-control': 'no-store'}});
}

// Only the native backend's explicitly named service binding has this RPC method.
export class PlayLicenseTest extends WorkerEntrypoint {
  async requestPurchase({userId, path, method, body} = {}) {
    if (!userId || userId !== this.env.RIG_PLAY_TEST_USER_ID) {
      return errorResponse(403, 'Geen toegang tot de RIG-betaaltest.');
    }
    if (!sitesGooglePlayPath(path, method)) return errorResponse(404, 'Niet gevonden.');
    try {
      return await harnessFor(this.env).request({userId, path, method, body});
    } catch {
      return errorResponse(503, 'De RIG-betaaltest is tijdelijk niet beschikbaar.');
    }
  }
}

export default {
  fetch: () => errorResponse(404, 'Niet gevonden.'),
  async scheduled(_event, env) {
    if (env.RIG_GOOGLE_PLAY_PROCESSING_ENABLED !== 'yes') return;
    try {
      const result = await harnessFor(env).collect({limit: 5});
      if (result.unavailable) throw new Error('License payment recovery unavailable');
    } catch (error) {
      // Expiry/disablement closes the test window for scheduled work as well.
      if (error?.code !== 'play_license_policy') throw error;
    }
  },
};
