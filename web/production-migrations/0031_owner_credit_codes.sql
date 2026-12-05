-- Owner-chosen credit codes for customers and testers. The owner sets the
-- amount (EUR1-50 in whole euros) and how many owner codes one account may
-- redeem in total, including this one. Every code needs fresh owner proof.
-- Installation creates no code, credit or provider request.
CREATE TABLE IF NOT EXISTS rig_owner_credit_codes (
 id TEXT PRIMARY KEY CHECK(length(id)=36),
 idempotency_key TEXT NOT NULL UNIQUE CHECK(length(idempotency_key)=36),
 code_hash TEXT NOT NULL UNIQUE CHECK(length(code_hash)=64 AND code_hash NOT GLOB '*[^0-9a-f]*'),
 site_id TEXT NOT NULL CHECK(site_id='appgprj_6aeec13b50448191b88da670dac8aa98'),
 owner_id TEXT NOT NULL CHECK(length(owner_id)=38),
 amount_cents INTEGER NOT NULL CHECK(amount_cents BETWEEN 100 AND 5000 AND amount_cents%100=0),
 max_per_user INTEGER NOT NULL CHECK(max_per_user BETWEEN 1 AND 20),
 audience TEXT NOT NULL CHECK(audience IN ('tester','customer')),
 label TEXT NOT NULL CHECK(length(label)<=60),
 request_hash TEXT NOT NULL CHECK(length(request_hash)=64),
 security_challenge_id TEXT NOT NULL UNIQUE,
 payload_hash TEXT NOT NULL CHECK(length(payload_hash)=64),
 created_at INTEGER NOT NULL CHECK(created_at>=0)
);
CREATE TABLE IF NOT EXISTS rig_owner_credit_code_redemptions (
 id TEXT PRIMARY KEY CHECK(length(id)=36),
 code_id TEXT NOT NULL UNIQUE REFERENCES rig_owner_credit_codes(id),
 user_id TEXT NOT NULL CHECK(length(user_id)=38),
 amount_cents INTEGER NOT NULL CHECK(amount_cents BETWEEN 100 AND 5000),
 created_at INTEGER NOT NULL CHECK(created_at>=0)
);
CREATE INDEX IF NOT EXISTS rig_owner_credit_code_redemptions_user ON rig_owner_credit_code_redemptions(user_id);
CREATE TRIGGER IF NOT EXISTS rig_owner_code_issue_guard BEFORE INSERT ON rig_owner_credit_codes
BEGIN
 SELECT RAISE(ABORT,'owner credit code requires a live owner and fresh owner proof') WHERE
  NOT EXISTS(SELECT 1 FROM rig_payment_environment WHERE id=1 AND mode='live')
  OR NOT EXISTS(SELECT 1 FROM rig_production_tenant WHERE id=1 AND mode='live' AND site_id=NEW.site_id)
  OR NOT EXISTS(SELECT 1 FROM rig_sites_identities WHERE site_id=NEW.site_id AND user_id=NEW.owner_id)
  OR EXISTS(SELECT 1 FROM rig_frozen_accounts WHERE user_id=NEW.owner_id)
  OR EXISTS(SELECT 1 FROM rig_tester_credit_code_issues WHERE code_hash=NEW.code_hash)
  OR NOT EXISTS(SELECT 1 FROM rig_owner_security_challenges_v2 c JOIN rig_owner_credentials k
   ON k.owner_id=c.owner_id AND k.credential_id=c.credential_id
   WHERE c.id=NEW.security_challenge_id AND c.owner_id=NEW.owner_id AND c.operation='owner-credit-code'
    AND c.payload_hash=NEW.payload_hash AND c.used_at=NEW.created_at AND c.use_token IS NOT NULL
    AND c.verified_counter=k.counter AND k.state='active' AND c.expires_at>NEW.created_at
    AND json_valid(c.payload_json) AND json_extract(c.payload_json,'$.idempotencyKey')=NEW.idempotency_key
    AND json_extract(c.payload_json,'$.codeId')=NEW.id AND json_extract(c.payload_json,'$.codeHash')=NEW.code_hash
    AND json_extract(c.payload_json,'$.amountCents')=NEW.amount_cents AND json_extract(c.payload_json,'$.maxPerUser')=NEW.max_per_user
    AND json_extract(c.payload_json,'$.audience')=NEW.audience AND json_extract(c.payload_json,'$.label')=NEW.label);
END;
CREATE TRIGGER IF NOT EXISTS rig_owner_code_issue_immutable_update BEFORE UPDATE ON rig_owner_credit_codes
BEGIN SELECT RAISE(ABORT,'owner credit codes are immutable'); END;
CREATE TRIGGER IF NOT EXISTS rig_owner_code_issue_immutable_delete BEFORE DELETE ON rig_owner_credit_codes
BEGIN SELECT RAISE(ABORT,'owner credit codes are immutable'); END;
CREATE TRIGGER IF NOT EXISTS rig_owner_code_redemption_guard BEFORE INSERT ON rig_owner_credit_code_redemptions
BEGIN
 SELECT RAISE(ABORT,'owner credit code redemption requires a code and an eligible identity') WHERE
  NOT EXISTS(SELECT 1 FROM rig_payment_environment WHERE id=1 AND mode='live')
  OR NOT EXISTS(SELECT 1 FROM rig_production_tenant t JOIN rig_owner_credit_codes c ON c.site_id=t.site_id
   WHERE t.id=1 AND t.mode='live' AND c.id=NEW.code_id)
  OR NOT EXISTS(SELECT 1 FROM rig_owner_credit_codes c JOIN rig_sites_identities i ON i.site_id=c.site_id AND i.user_id=NEW.user_id
   WHERE c.id=NEW.code_id)
  OR EXISTS(SELECT 1 FROM rig_frozen_accounts f JOIN rig_owner_credit_codes c ON f.user_id IN(NEW.user_id,c.owner_id) WHERE c.id=NEW.code_id)
  OR EXISTS(SELECT 1 FROM rig_play_review_account WHERE user_id=NEW.user_id)
  OR NOT EXISTS(SELECT 1 FROM rig_owner_credit_codes c
   WHERE c.id=NEW.code_id AND c.amount_cents=NEW.amount_cents AND c.owner_id<>NEW.user_id AND c.created_at<=NEW.created_at
    AND (SELECT COUNT(*) FROM rig_owner_credit_code_redemptions r WHERE r.user_id=NEW.user_id)<c.max_per_user);
END;
CREATE TRIGGER IF NOT EXISTS rig_owner_code_redemption_ledger AFTER INSERT ON rig_owner_credit_code_redemptions
BEGIN
 INSERT INTO rig_ledger(event_id,user_id,order_id,delta,created_at)
 VALUES('promo:owner-code:'||NEW.code_id,NEW.user_id,NULL,NEW.amount_cents,strftime('%Y-%m-%d %H:%M:%f',NEW.created_at/1000.0,'unixepoch'));
END;
CREATE TRIGGER IF NOT EXISTS rig_owner_code_redemption_immutable_update BEFORE UPDATE ON rig_owner_credit_code_redemptions
BEGIN SELECT RAISE(ABORT,'owner credit code redemptions are immutable'); END;
CREATE TRIGGER IF NOT EXISTS rig_owner_code_redemption_immutable_delete BEFORE DELETE ON rig_owner_credit_code_redemptions
BEGIN SELECT RAISE(ABORT,'owner credit code redemptions are immutable'); END;
CREATE TRIGGER IF NOT EXISTS rig_owner_code_ledger_guard BEFORE INSERT ON rig_ledger
WHEN NEW.event_id LIKE 'promo:owner-code:%'
BEGIN
 SELECT RAISE(ABORT,'owner credit code ledger requires matching redemption') WHERE NOT EXISTS(
  SELECT 1 FROM rig_owner_credit_code_redemptions r JOIN rig_owner_credit_codes c ON c.id=r.code_id
  WHERE NEW.event_id='promo:owner-code:'||r.code_id AND NEW.user_id=r.user_id AND NEW.order_id IS NULL
   AND NEW.delta=r.amount_cents AND r.amount_cents=c.amount_cents);
END;
CREATE TRIGGER IF NOT EXISTS rig_owner_code_ledger_immutable_update BEFORE UPDATE ON rig_ledger
WHEN OLD.event_id LIKE 'promo:owner-code:%' OR NEW.event_id LIKE 'promo:owner-code:%'
BEGIN SELECT RAISE(ABORT,'owner credit code ledger is immutable'); END;
CREATE TRIGGER IF NOT EXISTS rig_owner_code_ledger_immutable_delete BEFORE DELETE ON rig_ledger
WHEN OLD.event_id LIKE 'promo:owner-code:%'
BEGIN SELECT RAISE(ABORT,'owner credit code ledger is immutable'); END;
