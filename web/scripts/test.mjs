import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {ensureFixtures} from './generate-fixtures.mjs';
// Explicit regression gates. Operator/deployment scripts are never executed.
const groups={
 unit:[
  'release-manifest','swap-face-check','rig-filters','filter-catalog-proxy','web-parity-ui','agent-chat-ui','agent-failure-ui',
  'public-site-worker','native-auth','native-review-login','native-play-license-routing','native-start-photo','native-login-language','native-login-origin-fixture','native-provider-balance','history-privacy-ui','account-service-path','account-deletion-page-ui','owner-account-service-ui',
  'android-site-entry','android-store-boundary','google-play-payments-ui','google-play-purchases','google-play-financial','google-play-inspection','google-play-foreign-cancellation','google-play-oauth-vault','google-play-push-rtdn','google-play-publisher','google-play-commerce-protocol','google-play-license-harness','google-play-accounting',
  'browser-preparation-capability-ui','screen-recording-crop-ui','browser-cleanup-preparation','browser-cleanup-aac','browser-cleanup-compositor','browser-cleanup-ui','browser-cleanup-client','overlay-cleanup-contract','workflow-client-contract','workflow-inputs','workflow-runtime',
  'invoice-pdf','invoice-mail','commerce-documents','commerce-ui','commerce-routes','owner-administration-operations','owner-administration-ui','owner-users-ui','owner-tester-credit-ui','owner-tester-code-ui','owner-users-query','native-account-activity','profit-policy','fixed-products','owner-security-client','owner-finance-ui','mollie-checkout-url','edit-mode-ui','human-recast-ui','guided-flow-ui','mobile-generation-lifecycle-ui','large-media-ui','local-media-security-ui','owner-provider-ui','native-site-ui','multiuser-trim-ui','video-capability','ui-lifecycle','invitation-ui',
  'sponsored-generation-ui','sponsored-payments-ui','multiuser-ui-integration','closed-payment-ui','funding-payments-ui','funding-diagnostics',
  'browser-recording-integrity','browser-frame-padding','browser-edit-dimensions','rig-mcp','rig-chatgpt-files','rig-sites-app','rig-plugin-link','build-rig-sites','closed-ui-artifact',
  'generation','invitation-render-budget','customer-security-client','rig-inline-inputs','rig-inline-assets','rig-inline-generation','rig-r2-delivery','rig-r2-inputs','payment','payment-body','payment-rejections','private-upload','provider-response','result-store',
  'social-providers','social-transaction','social-login','price-estimate','price-preflight','reference-model-selection','reference-model-adapters','media-binding','media-redirect','consent-assets','production-bridge-auth',
  'credit-ledger-paging','webhook-bridge','webhook-worker','owner-fal-guard','closed-video-worker','sites-provider-relay','production-ingress','connector-oauth','claude-video','claude-quote-ui'
 ],
 workerd:[
  'social-store-workerd','social-private-workerd','social-studio-workerd','native-auth-workerd','connector-oauth-workerd','claude-video-workerd','native-play-review-workerd','reviewer-credit-backing-workerd','account-service-requests-workerd','owner-test-credit-workerd','tester-credit-codes-workerd','owner-credit-codes-workerd',
  'google-play-credit-store-workerd','google-play-backing-workerd','google-play-fulfillment-store-workerd','google-play-license-test-funding-workerd','google-play-license-harness-workerd','google-play-foreign-cancelled-recovery-workerd','google-play-license-worker','google-play-commerce-workerd','google-play-accounting-workerd',
  'provider-admission-workerd','customer-security-workerd','video-drafts-workerd','router-rate-limit-workerd',
  'production-workflow-stores-workerd','production-workflow-client-workerd','workflow-runner-workerd','workflow-budget-workerd','workflow-http-workerd','funding-admission-workerd','funding-coverage-workerd','owner-funding-coverage-workerd','funding-production-boundary-workerd','funding-compression-workerd',
  'invoice-store-workerd','invoice-payment-workerd','invoice-delivery-workerd','purchase-billing-workerd','commercial-checkout-workerd','customer-support-workerd','accounting-export-workerd','owner-recovery-workerd','owner-users-workerd','preparation-budget-workerd','owner-security-workerd','profit-guard-workerd','owner-finance-workerd','sites-bridge','closed-video-worker-workerd','credit-ledger-workerd','sponsor-input-refund','rig-input-verification','rig-r2-verification','rig-provider-inputs',
  'durable-media-lease','sponsored-invitation','closed-fresh-d1','sponsored-video-workerd','production-payment-workerd','production-private-workerd','production-commerce-workerd','production-readiness-workerd','production-invitation-workerd','production-video-workerd','owner-provider-funding-workerd','production-collector-workerd','billing-refusal-workerd','gateway-relay-workerd'
 ],
 media:['workflow-fal-adapter','workflow-mp4-inspect','mp4-inspect','mp4-edit-support','video-preparer','cloud-media-service','long-duration','closed-video-service','normalize']
};
const group=process.argv[2];if(!Object.hasOwn(groups,group)||process.argv.length!==3)throw Error('Choose unit, workerd or media.');
await ensureFixtures();
const env={...process.env};
for(const key of Object.keys(env))if(/^(?:FAL_|MOLLIE_|ZOHO_|GOOGLE_PLAY_|CLOUDFLARE_|CF_|RIG_|SUPABASE_)/.test(key))delete env[key];
env.CLOUDFLARE_CF_FETCH_ENABLED='false';env.WRANGLER_SEND_METRICS='false';
const result=spawnSync(process.execPath,['--test','--test-concurrency='+ (group==='unit'?'2':'1'),...groups[group].map(name=>name+'.test.mjs')],{cwd:fileURLToPath(new URL('../',import.meta.url)),stdio:'inherit',env});
if(result.error)throw result.error;
process.exitCode=result.status??1;
