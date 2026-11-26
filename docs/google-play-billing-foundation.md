# Google Play commerce: implementation and activation

For the current source changes, observed Console configuration and remaining
real purchase/release gates, use the [26 November launch checklist](google-play-launch-readiness.md).
The dated observations below are historical, not an assertion that sales are live.

Status on **19 November 2026**: Android billing, the production-worker composition,
atomic D1 fulfillment, provider authentication, recovery and owner evidence export
are implemented in source. Automated checks use synthetic Google replies and
local D1. No actual Google purchase, refund, bank settlement, Console catalog or
deployed activation is established by those checks. Purchases default **off**.
See [the Android release gates](android-release.md).

## Customer flow and price policy

The native Android client uses BillingClient and authenticated
`/api/native/payments/google-play/` requests. The older browser wrapper used
Digital Goods and Payment Request. The ordinary website keeps Mollie. Android
never falls back to Mollie when Play is unavailable. Existing RIG credit
remains usable through the normal price-confirmed video flow.

On 24 November 2026 the owner approved these Google Play checkout prices for
Belgium and the Netherlands. Each purchase grants the specified RIG wallet value.

| Consumable product ID | Google checkout price | RIG wallet credit |
| --- | ---: | ---: |
| `rig_credit_5` | €7.49 | €5.00 |
| `rig_credit_10` | €14.49 | €10.00 |
| `rig_credit_25` | €35.99 | €25.00 |

The server requires an approved EUR price policy. Before Google's purchase sheet,
the browser checks Google's actual currency and exact price and creates an owned,
funded intent. After payment, actual Google developer revenue after taxes and
fees must cover the entire wallet value. This preserves RIG's separate per-video
margin policy. Missing financial evidence causes review/retry, never an assumed
fee rate. Configure the BE/NL country restriction in Play Console.
A runtime EUR check alone does not enforce a buyer's country.

## Contracts

The signed Sites bridge supplies the authenticated RIG user. Browser payloads
cannot choose another user, wallet amount, payment realm or account binding.

| Operation | Contract |
| --- | --- |
| `GET /api/payments/google-play/config` | Unconfigured: `{enabled:false}`. Configured: `enabled`, `recoveryReady`, server `accountId`, products with approved price cents, EUR and `mode:"live"`. |
| `POST /api/payments/google-play/intents` | Exactly `{productId,requestId}` with UUID. Atomic admission reserves conservative supplier capacity before checkout. Repeated owned IDs recover their intent. |
| `POST /api/payments/google-play/confirm` | Exactly `{intentId,productId,purchaseToken}`. Encrypts retry material and verifies the owned purchase. `credited` means a durable wallet event, never pending/review. |
| `GET /api/payments/google-play/status` | Owned status; optional exact `?intentId=<UUID>`. No token in URLs. |
| `POST /api/payments/google-play/rtdn` | Independent Google OIDC and exact Pub/Sub subscription. Browser bridge identity cannot authenticate this route. |

There is no public test-mode parameter. Production composition defaults to live,
requires the matching physical DB realm and rejects license TEST purchases.

## Ownership, secrets and replay protection

The verifier calls only fixed package `dev.andyarijs.rig` at Google Publisher.
It checks SKU, quantity one, state, refundable quantity and test/live context.
Google's obfuscated account ID must match the server-bound RIG account. New
intents derive that ID by secret HMAC over site, realm, user and package. Recovery
uses the immutable ID saved on the owned intent, so HMAC rotation does not orphan
pending purchases. An extra browser `accountId` is rejected.

The documented Android Browser Helper billing 1.2.0 extension requires a 64-character
lowercase hexadecimal ID before checkout, then forwards it to Google's actual
`setObfuscatedAccountId` setter. Upstream drops that field. Native tests prove
parsing and forwarding; only a real Play receipt can prove the complete path.

Only provider reads mint private in-memory proof capabilities. A JSON copy,
notification or Orders record alone cannot grant credit. Globally unique token
hashes, immutable credit claims and ledger events prevent duplicate credit.
Multiple paid tokens for one intent cannot create multiple entitlements; the
extra purchase needs refund handling. D1 rechecks obligations and funding inside
admission/fulfillment transactions. Existing wallet/spend/freeze gates remain.

Runtime service-account secrets use RS256 OAuth with exact Android Publisher
scope and Google's fixed token endpoint. Reads/timeouts/cache are bounded and
redirects rejected. Retry tokens are AES-256-GCM encrypted and bound to package,
realm, token hash and key ID. Retain old encryption keys during outstanding
recovery. Unknown keys/tampering fail closed. Raw purchase/access tokens stay out
of public responses, reports, logs and browser persistence.

## Recovery, consumption and refunds

The **server** consumes after durable credit; the frontend never consumes. A
durable attempt marker precedes a write. Uncertain writes require a new Google
read; distinct inspection IDs prevent reusing one proof as a fresh inspection.

RTDN verifies Google RS256, expected verified email, exact audience and subscription.
It commits encrypted inbox delivery before ACK. Messages prompt provider reads;
they are not entitlement proof. Unsupported/test messages receive durable audit
records, and failed processing retries. Scheduled recovery also handles queued
confirmations and receipts.

The shared Play topic can deliver license-test purchases to the live inbox.
Only a successful Google lookup that validates the TEST context can mint the
private ignore capability; notification fields and error codes cannot do so.
The bound inbox row then completes as `ignored_google_test_purchase`, without
creating a live receipt, credit, refund or consumption. An atomic check refuses
to ignore a token that acquired a live receipt or claim concurrently. Duplicate
delivery does not repeat that Google lookup. Malformed or unavailable lookups
remain retryable, and owned live purchase verification still rejects TEST.
This does not forward notifications to the isolated test wallet; its own
collector remains responsible for test recovery and refund reconciliation.

Voided Purchases uses a durable page cursor and overlapping completed windows.
A page advances after committed reversals. Google exposes a 30-day seen-time
window: monitor collector failures; this is not unlimited accounting history.
Full verified refunds/cancellations/voids append compensating ledger entries;
spent credit may freeze the account rather than erase history. Partial money
refunds require review/freeze, not a whole-wallet reversal. Quantity refunds
support only the one-unit contract. Google documents no refund idempotency key:
record attempts durably, reread and reconcile uncertain writes before retrying.
Pausing new sales must leave processing/recovery enabled.

Consumed, credited receipts also remain in the bounded recovery queue. Once a
day, recovery reads their stored Google Order under the same per-token lease;
it does not reopen checkout, recalculate the original price, grant credit,
consume again or initiate another refund. This catches non-revoking cash refunds
and partial refunds even when RTDN is absent and the voided-purchases feed is
empty. A temporary Orders failure retries after five minutes. A full verified
refund reverses the original wallet event once; a partial or ambiguous refund
keeps the original grant and freezes the account for review. Later successful
reads do not clear an existing security review or freeze.

The latest verified Orders snapshot is preserved alongside the immutable
credit-grant snapshot. A receipt already reversed by another recovery path is
not reopened by a delayed processed-order response. If that earlier reversal
had no updated Orders money evidence, its cash-refund amount remains unknown
in the accounting export; wallet reversal alone is never bank-refund evidence.
The sweep shares the collector's bounded limit and requires processing and the
existing recovery schedule to remain enabled.

## Configuration: default off

| Setting | Purpose |
| --- | --- |
| `RIG_GOOGLE_PLAY_PROCESSING_ENABLED=yes` | Configured processing/recovery. Keep enabled when pausing new sales. Missing/default is off. |
| `RIG_GOOGLE_PLAY_SALES_ENABLED=yes` | New intents. Missing/default is off. |
| `RIG_GOOGLE_PLAY_PRICES` | JSON string containing the approved BE/NL price policy shown below. |
| `GOOGLE_PLAY_SERVICE_ACCOUNT_JSON` (Secret) | Narrowly authorized Publisher service account and private key, JSON. |
| `RIG_GOOGLE_PLAY_ACCOUNT_HMAC_KEY` (Secret) | Account binding for new intents. |
| `RIG_GOOGLE_PLAY_TOKEN_KEYS_JSON` (Secret) | JSON keyring `{keyId:base64url_32_byte_key}`. Retain required old keys. |
| `RIG_GOOGLE_PLAY_TOKEN_KEY_ID` | Current encryption key ID. |
| `RIG_GOOGLE_PLAY_PUBSUB_EMAIL` | Exact push-auth service-account email. |
| `RIG_GOOGLE_PLAY_PUBSUB_AUDIENCE` | Verified bridge origin plus `/api/payments/google-play/rtdn`. |
| `RIG_GOOGLE_PLAY_PUBSUB_SUBSCRIPTION` | Exact `projects/.../subscriptions/...`. |

On 24 November 2026, Play Console showed the three approved prices in both
Belgium and the Netherlands after reload, with zero active purchase options.
Cloudflare deployed `rig-closed-test-video-private-v1` from `1e34d32c` to
`b1507486` (Ready, 100% traffic). The only change was adding the text binding
`RIG_GOOGLE_PLAY_PRICES`. Its value matched the JSON below on readback. There
were no other `RIG_GOOGLE_PLAY_*` bindings, so processing and sales remained
off. Both monetary fields use EUR cents.

```json
{
  "version": "rig-play-prices-v1",
  "currency": "EUR",
  "products": [
    {"productId": "rig_credit_5", "creditsCents": 500, "priceCents": 749},
    {"productId": "rig_credit_10", "creditsCents": 1000, "priceCents": 1449},
    {"productId": "rig_credit_25", "creditsCents": 2500, "priceCents": 3599}
  ]
}
```

Apply reviewed migration `0018_google_play_fulfillment.sql` only to the intended
DB after preceding migrations. Keep the verified production site/bridge/tenant
and its live DB separate from test. Never put credentials into Git/chat/artifacts.

Live fulfillment also requires reviewed migration
`0028_google_play_issued_backing.sql`. Install it only while processing and sales
are disabled and both existing Google claims and reversals are zero; enforce
that prerequisite in the same atomic D1 batch as the additive schema changes.
There is no seed or backfill. A live grant creates its immutable resource-backing
proof atomically with the original wallet event, using the owned receipt and
actual private Google net-revenue evidence. Preparation and video admission
recognize this backing after consumption and after new sales are paused. A
verified reversal removes spendable backing and freezes an indebted wallet;
an arbitrary positive balance, test receipt or partial-refund notice cannot
mint a new entitlement. Missing original fulfillment or backing guards keeps
live purchasing unavailable. Failed verification retains only safe categories
(account, environment, product or token mismatch), never raw provider text.

## Private license-test harness

`createGooglePlayLicenseTestHarness` in `web/google-play-license-harness.mjs` is a
private operator library. The optional `web/google-play-license-worker.mjs`
exposes it to the native backend through a named Workers RPC service binding. It
reuses the same controller with static test mode. It requires distinct physical
test/production DB UUIDs and a small operator allowlist. Every action checks the
test DB mode and expiring default-off `rig_google_play_test_policy` before reading
provider secrets or network. SQL caps lifetime claims plus outstanding holds at
at most 10,000 cents. No Fal, video, media or Mollie operation is exposed.

Only payment config/intents/confirmation/status and bounded collection are allowed.
The fixed `.invalid` Request namespace is internal, not a website. License TEST
receipts remain bound to the test user/SKU. Actual Google zero-value license
orders may credit this bounded **test wallet**; their reported amounts are
preserved and marked license-test evidence. A bound, processed license-test Order
without any full or partial refund history may omit developer revenue; that value
stays unknown (`null`), and only the separate test-policy budget funds its test
credit. Missing Orders or non-processed states stay review; live Orders still
require verified net revenue.
No payment, financial source or settlement is invented.

Local unit/D1 tests establish isolation/composition with synthetic providers.
Real acceptance needs Console approval, signed test-track build, verified domain,
test products, allowlisted policy/operator and scoped runtime credentials. Run
purchase/pending/cancellation/recovery/refund cases there before customer sales.
An offline fixture is not a real Google acceptance run.

### Running the native license test

On 24 November 2026 the separate D1 database `rig-google-play-license-test`
reported mode `test`, schema `rig-google-play-v1`, a disabled test policy
and zero wallet events or credit claims. The RIG-scoped Publisher service
account had Play Console access. These checks establish preparation only.

1. Use the selected RIG account on the phone. For RIG's owner-provider
   account, install the internal owner-test build (0.2.10 or later). The
   owner's single €5 test package is available only with a server-confirmed
   test configuration. Android 0.2.9 requires a regular RIG customer account.
   The Google account that installed
   the app must also be a Play license tester. Check the Google account and the
   test payment method on Google's sheet before confirming.
2. Deploy the private worker with no routes, `workers_dev=false` and
   `preview_urls=false`. Bind only the dedicated test D1 as `RIG_PLAY_TEST_DB`.
   Pin its actual UUID as `RIG_PLAY_TEST_DB_ID` and the distinct live D1 UUID
   as `RIG_PLAY_PRODUCTION_DB_ID`. Initialize the empty test database with
   `production-schema.sql`, `0015_funding_coverage.sql` and
   `0018_google_play_fulfillment.sql`, and insert its environment row with
   mode `test`. Configure the same single RIG user ID in `RIG_PLAY_TEST_USER_ID`
   on the private test worker and the native commerce worker.
3. On the private test worker set the approved prices, site ID, dedicated
   account HMAC and token encryption keyring, and scoped Publisher credentials
   listed above. Enable processing there. Set the expiring D1 test policy for
   just that RIG user, with 500 cents for one €5 test grant. Enable sales on the
   test worker only. Its optional scheduled handler retries through the existing
   collector during the test window, including after the phone goes offline.
   It accepts no HTTP push notifications.
4. Bind `RIG_PLAY_LICENSE_TEST` on the worker that runs `handleNativeApi`
   to the test worker's named entrypoint `PlayLicenseTest`. An authenticated
   tester's config should return `mode:"test"`, a bound account ID and the
   approved price. All other RIG accounts keep their existing billing route.
   Activate the €5 purchase option in Play Console when ready for the test.
5. Complete a Google test purchase, restart the app and check the owned
   `/status` and the test ledger for a single 500-cent grant and consumption.
   The normal account balance still comes from the live wallet. Pause test
   sales first, finish outstanding recovery, then disable the policy and the
   scheduled trigger. Keep the tester's routing pin until recovery is complete.

## Finance evidence and remaining gates

The owner Google report/CSV preserves exact Orders units/nanos, immutable
credit-grant snapshots, later refunds and wallet events. Derived fees require
complete unrefunded gross/tax/net evidence. Missing values stay unknown.
Developer revenue is **not a reconciled bank payout** and wallet issuance is not
a second cash sale. This is source evidence for Accountable, not a complete tax
journal. No Mollie invoice, automatic Accountable import or Peppol delivery is
fabricated for a Google order.

Before activation, confirm net coverage, complete the BE/NL Console setup and
configure scoped Publisher access and authenticated Pub/Sub. Verify the distribution
certificate, domain and login, run isolated real license tests and review the
migration and deployment evidence. Reconcile the first real sale and settlement
separately. Account deletion, AI reporting and reviewer access remain store gates.

## Primary sources checked

- [Product v2](https://developers.google.com/android-publisher/api-ref/rest/v3/purchases.productsv2), [verification](https://developers.google.com/android-publisher/api-ref/rest/v3/purchases.productsv2/getproductpurchasev2), [consume](https://developers.google.com/android-publisher/api-ref/rest/v3/purchases.products/consume) and [billing security](https://developer.android.com/google/play/billing/security): ownership, state, test context and entitlements.
- [Orders](https://developers.google.com/android-publisher/api-ref/rest/v3/orders) and [refund](https://developers.google.com/android-publisher/api-ref/rest/v3/orders/refund): Money, revenue and refund states; no documented refund idempotency key.
- [Voided list](https://developers.google.com/android-publisher/api-ref/rest/v3/purchases.voidedpurchases/list) and [resource](https://developers.google.com/android-publisher/api-ref/rest/v3/purchases.voidedpurchases): window, pagination and quantity refunds.
- [RTDN](https://developer.android.com/google/play/billing/rtdn-reference), [Pub/Sub push authentication](https://docs.cloud.google.com/pubsub/docs/authenticate-push-subscriptions), [service-account OAuth](https://developers.google.com/identity/protocols/oauth2/service-account): notifications, identity and token exchange.


### Oude terugbetaalde aankoop in de afgeschermde betaaltest

Een vóór 26 november 2026 opgeslagen, generiek afgekeurde testpoging kan een
oude echte aankoop bevatten die Google al heeft terugbetaald. Alleen de private
licentietest mag die begrensd opnieuw lezen: maximaal vijf totale pogingen met
backoff, dezelfde gebruiker, intent, SKU, accountbinding en tokenhash. Twee verse
private Google-bewijzen moeten overeenkomen: een echte `CANCELLED` aankoop met
restitueerbare hoeveelheid nul, en de bijbehorende `REFUNDED` bestelling.
Daarna schrijft één bewaakte transactie uitsluitend een negatieve markering en
`cancelled` op de oude intent. Er komt geen testreceipt, tegoed, consume- of
refundverzoek. De gewone live- en testcreditcontroles blijven gelden.

Alleen de eigen geauthenticeerde teststatus geeft `ignoredCancelledPurchases`
terug (maximaal vijf). Iedere vermelding bindt tokenhash, product en account aan
`purchaseMode: live`, `receiverMode: test`, `reason: cancelled_refunded` en het
verificatietijdstip. Een client mag uitsluitend de exact bijbehorende oude
`PURCHASED` SDK-vermelding overslaan; pending, onbekende en andere aankopen
blijven blokkeren. Een statuscontrole start nooit zelfstandig een nieuwe aankoop.
