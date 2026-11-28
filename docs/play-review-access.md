# Google Play reviewer access

This is an optional, RIG-owned demo login for Google's app review. It does not
share a ChatGPT account and is not the account used by the twelve closed-test
participants. Existing ChatGPT sign-in and customer/owner rules remain available.

The repository and migration install this feature **disabled**. No real account,
credential, credit, provider call, deployment or Play Console change is performed
by these files. A reviewer begins with **€0** unless an operator separately
approves and grants a finite amount to its one existing customer wallet.

## Operator configuration

The private Worker requires all of:

| Binding | Value |
| --- | --- |
| `RIG_PLAY_REVIEW_ENABLED` | `yes` only after explicit activation |
| `RIG_PLAY_REVIEW_USER_ID` | One new, fixed `u-<UUID>`; never the pinned owner |
| `RIG_PLAY_REVIEW_USERNAME` | Pinned username, 3–80 ASCII letters/digits/`._-` |
| `RIG_PLAY_REVIEW_CREDENTIAL_SHA256` | Lowercase SHA-256 of the review credential |
| `RIG_PLAY_REVIEW_VERSION` | Positive integer as text, initially `1` |

Keep the plaintext review credential only in the operator's secure credential
store and Google's App access instructions. Generate at least 32 random bytes,
encoded as 43+ base64url characters. Do not paste it into chat, source, a command
argument, logs, a browser URL, or a shared ChatGPT account. Enter the hash through
the private deployment's secret/configuration interface; the public relay and
Sites frontend receive neither the hash nor a provider/bridge secret.

D1 must contain a matching enabled singleton in `rig_play_review_account` and a
new `rig_sites_identities` row for the same user. Its `subject_hash` is exactly
`SHA256("rig-play-review-identity-v1\0" + userId)` as UTF-8. Both user and subject
must be unused: insert a new identity and let UNIQUE constraints reject a
collision; never replace or update an existing customer's identity. The account's
username, credential SHA-256 and credential version must match the private
bindings. Changing the identity must never select or take over the owner.

An absent ledger is a zero wallet. Provisioning and signing in never insert a
credit ledger entry. A funded demonstration requires a separately reviewed,
finite existing-ledger grant and the normal provider budgets. Repeated login,
reinstallation, a new device or a new session does not replenish that grant.

## Activation and verification

1. Back up the production D1 privately and retain its identifier and restoration
   procedure. Review the complete local diff and verification results.
2. Install `web/production-migrations/0024_play_review_access.sql` after the
   existing customer-security (`0016`) and native-auth (`0019`) migrations. Its
   singleton starts disabled and it preserves the ordinary credential tables.
3. Deploy the compatible private Worker, public ingress and Sites sign-in page
   with the reviewer binding still disabled. Provision the new fixed identity
   and matching account fields with D1 `enabled=0`; keep its wallet at zero.
4. Following approval, set the private bindings and explicitly set D1
   `enabled=1`. Sites reads credential-free readiness from the fixed API host;
   it shows the form only while readiness returns exactly `{enabled:true}`.
5. Verify real Android login, one-price/one-confirmation behavior and the fixed
   account on two fresh devices. Each session enrolls its own normal UV passkey;
   both see the same wallet and owned media. Verify zero funds refuse spending.
   No local fixture test counts as a paid production generation or Play purchase.
6. If a funded review is approved, grant the separately approved amount once to
   that fixed user and publish the reusable username/credential and complete
   navigation instructions in Play Console's App access section.

GET `/api/native/auth/play-review` exposes only `{enabled:boolean}` with no-store.
POST accepts exactly `{username,credential,challenge}` as bounded JSON. Sites
sends it server-to-server to the source-pinned API host. Browser Origin and
Authorization headers are rejected. The existing fixed callback, PKCE verifier,
one-use five-minute code and normal 30-day native session remain unchanged.
The review password has no automatic calendar expiry; revoke it explicitly.

The private login budget is ten authenticated attempts per minute across this
one account, with the existing source-keyed trusted edge rate limit covering
rejected public attempts. At most five pending codes and twelve active reviewer
sessions can exist. New successful login attempts
collect expired reviewer codes and expired/revoked sessions; cascading deletion
also removes their credentials and challenges. The one fixed wallet persists.
These limits apply to Google's demo account, not to closed-test recruitment.

## Revocation, rotation and rollback

For **permanent revocation**, set the D1 account `enabled=0`. Its trigger
invalidates all issued reviewer tickets and native sessions immediately, including
an operation whose passkey proof was prepared before the change. Enabling the
account again does not revive those sessions. Changing D1 credential version,
hash, username or identity has the same invalidation effect. Rotate the credential
by disabling D1, replacing its hash and incrementing the version in both D1 and
private bindings, then enabling D1 after approval.

The environment flag is an immediate **pause**: while disabled, login and all
existing reviewer-session authentication fail. Turning that flag back on with
unchanged D1 configuration can make unexpired sessions usable again. Always use
D1 `enabled=0` or a credential-version rotation when the intent is to revoke
access permanently; do not rely on toggling an environment flag for revocation.

Before reverting to older server code, permanently disable the D1 account and
disable the environment flag. Keep the additive schema and its independent
customer-generation trigger installed. Do not drop the reviewer tables or
restore a database backup merely to undo application code; the reviewer wallet,
ordinary customer records and audit history must remain consistent. Existing
customers continue using their original passkey enrollment and owner funding
continues requiring the separate owner authorization.

The focused local regression gates are `native-play-review-workerd.test.mjs`,
`native-auth-workerd.test.mjs`, `customer-security-workerd.test.mjs` and
`native-review-login.test.mjs`. Fixtures use isolated D1, real software WebAuthn
signatures and explicit test-only ledger funds; all outbound provider calls are
forbidden.
