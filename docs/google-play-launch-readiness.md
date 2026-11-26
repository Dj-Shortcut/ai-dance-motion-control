# Google Play commercial launch gates

Checked on 26 November 2026. This checklist separates source tests, deployed
configuration, actual Google purchases and bank settlement. A passing local
fixture is not a real Play purchase, and fourteen test days do not automatically
grant production access.

## Observed Console state

- Closed Alpha version 0.2.11/code 13 was available to selected testers from
  26 November at 05:01 Europe/Brussels. The fourteen-day gate was still open.
- App content had no outstanding declarations; policy status showed no issues.
- The developer account was enrolled in the 15% service-fee programme.
- The EUR 5 wallet option was already active. After the owner's explicit current
  confirmation, EUR 10 and EUR 25 options were activated and reread as active,
  with the approved prices in Belgium and Netherlands. Other regions remained
  unavailable on those two options. Activating the catalog does not turn on
  RIG's server-side processing or sales flags.
- The approved checkout prices are EUR 7.49, 14.49 and 35.99 for wallet values
  EUR 5, 10 and 25 respectively. Wallet face value is not the gross sale price.
- The Cloud project `rig-app-514014` had the Publisher API enabled, Pub/Sub API
  disabled and no linked Cloud billing account. No Cloud billing was activated.

## Deployment baseline

The private production Worker was `dced73c8-1b93-4e21-818a-6397926719e7`.
Its only production Google Play setting was the approved price policy. Processing,
new sales, production Publisher credentials and authenticated Pub/Sub settings
were absent. The existing five-minute recovery schedule was present. Production
Play intents, attempts, receipts, claims, reversals and notifications all had zero
rows. These observations are time-specific and must be refreshed before release.

Keep new sales off while configuring and testing. Pausing sales after launch
must leave processing, consumption, notifications and refund recovery enabled.

## Acceptance before commercial activation

1. Build and verify the optimized signed AAB with the existing upload identity;
   retain the mapping, R8 metadata and native debugging symbols. Test the optimized
   artifact on a device, including sign-in, passkeys, checkout and media preparation.
2. Back up the complete application database and Worker artifacts/settings before
   the additive backing migration. Installation with existing Play claims requires
   a separate reviewed backfill plan; do not silently omit their backing.
3. Install the backing migration atomically and deploy the reviewed source while
   preserving the existing tenant, native sign-in, tester codes, private media,
   device confirmations, secrets and funding limits.
4. Configure a narrowly authorized Publisher identity for only RIG, authenticated
   Pub/Sub push, account-binding HMAC and token-encryption keyring. Retain existing
   key IDs while recovery material still depends on them. Verify the exact push
   audience, service identity and subscription; unauthenticated messages never
   authorize a credit or refund.
5. Verify the real isolated Play license flow: purchased, pending, cancellation,
   reconnect, process death, repeated confirmation and refund/reversal. Confirm
   one durable credit and usable backing, server consumption after credit, and
   no second grant when a confirmation or notification is repeated. Preserve the
   separate test wallet and routing until outstanding recovery finishes.
6. Obtain a separate user-approved real purchase/refund acceptance run, with a
   stated spending limit. Verify the actual account binding, approved price,
   Google net revenue, wallet delta and refund result. Do not charge or refund
   anyone as part of an unattended release check.
7. Confirm bank payout configuration and reconcile the first real settlement.
   Google developer revenue and a RIG credit reversal are not bank statements.
   Use the owner Google report/CSV for source evidence; it does not invent a
   Mollie invoice or Peppol delivery for a Google purchase.
8. Once the continuous twelve-tester/fourteen-day requirement is met, submit the
   production-access application with the real test findings, then await Google's
   decision and review of the production release.

## DEX warning

Google's upcoming DEX requirements take effect in February 2027. The code 13
bundle had unoptimized DEX above the size threshold. The release build must use
R8 optimization, shrinking and obfuscation, rather than suppressing the warning
or keeping the entire application. Verify the actual built bundle and retain
diagnostics; changing Gradle flags alone does not prove runtime compatibility.

## Primary references

- [Google Play testing and production access](https://support.google.com/googleplay/android-developer/answer/14151465)
- [Upcoming DEX requirements](https://support.google.com/googleplay/android-developer/answer/17492799?hl=en)
- [Billing setup and notifications](https://developer.android.com/google/play/billing/getting-ready)
- [Authenticated Pub/Sub push](https://docs.cloud.google.com/pubsub/docs/authenticate-push-subscriptions)
- [Pub/Sub pricing](https://cloud.google.com/pubsub/pricing)
- [Google Play service fees](https://support.google.com/googleplay/android-developer/answer/112622)
- [RIG billing contracts and recovery](google-play-billing-foundation.md)
