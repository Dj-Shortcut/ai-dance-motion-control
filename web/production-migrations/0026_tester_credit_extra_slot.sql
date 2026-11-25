-- One additional, explicit owner-funded slot for Ad plus twelve Fiverr testers.
-- The original twelve immutable grants and their ledger guards stay unchanged.
-- This migration grants no credit and never enlarges an existing gift.
CREATE TABLE IF NOT EXISTS rig_tester_credit_extra_grants (
 id TEXT PRIMARY KEY CHECK(length(id)=36),
 idempotency_key TEXT NOT NULL UNIQUE CHECK(length(idempotency_key)=36),
 campaign TEXT NOT NULL CHECK(campaign='play-closed-20261125'),
 slot INTEGER NOT NULL UNIQUE CHECK(slot=13),
 site_id TEXT NOT NULL CHECK(site_id='appgprj_6aeec13b50448191b88da670dac8aa98'),
 owner_id TEXT NOT NULL CHECK(length(owner_id)=38),
 user_id TEXT NOT NULL CHECK(length(user_id)=38 AND user_id<>owner_id),
 amount_cents INTEGER NOT NULL CHECK(amount_cents=500),
 request_hash TEXT NOT NULL CHECK(length(request_hash)=64),
 security_challenge_id TEXT NOT NULL UNIQUE,
 payload_hash TEXT NOT NULL CHECK(length(payload_hash)=64),
 created_at INTEGER NOT NULL CHECK(created_at>=0),
 UNIQUE(campaign,user_id)
);
CREATE TRIGGER IF NOT EXISTS rig_tester_credit_extra_grant_guard BEFORE INSERT ON rig_tester_credit_extra_grants
BEGIN
 SELECT RAISE(ABORT,'extra tester credit requires the final slot and fresh owner proof') WHERE
  (SELECT COUNT(*) FROM rig_tester_credit_grants)<>12
  OR EXISTS(SELECT 1 FROM rig_tester_credit_extra_grants)
  OR EXISTS(SELECT 1 FROM rig_tester_credit_grants g WHERE g.user_id=NEW.user_id OR g.id=NEW.id
   OR g.idempotency_key=NEW.idempotency_key OR g.security_challenge_id=NEW.security_challenge_id)
  OR NOT EXISTS(SELECT 1 FROM rig_payment_environment WHERE id=1 AND mode='live')
  OR NOT EXISTS(SELECT 1 FROM rig_production_tenant t WHERE t.id=1 AND t.mode='live' AND t.site_id=NEW.site_id)
  OR NOT EXISTS(SELECT 1 FROM rig_sites_identities i WHERE i.site_id=NEW.site_id AND i.user_id=NEW.user_id)
  OR NOT EXISTS(SELECT 1 FROM rig_sites_identities i WHERE i.site_id=NEW.site_id AND i.user_id=NEW.owner_id)
  OR EXISTS(SELECT 1 FROM rig_frozen_accounts WHERE user_id IN(NEW.user_id,NEW.owner_id))
  OR EXISTS(SELECT 1 FROM rig_play_review_account WHERE user_id=NEW.user_id)
  OR NOT EXISTS(SELECT 1 FROM rig_owner_security_challenges_v2 c JOIN rig_owner_credentials k ON k.owner_id=c.owner_id AND k.credential_id=c.credential_id
   WHERE c.id=NEW.security_challenge_id AND c.owner_id=NEW.owner_id AND c.operation='tester-credit'
    AND c.payload_hash=NEW.payload_hash AND c.used_at=NEW.created_at AND c.use_token IS NOT NULL
    AND c.verified_counter=k.counter AND k.state='active' AND c.expires_at>NEW.created_at
    AND json_valid(c.payload_json) AND json_extract(c.payload_json,'$.idempotencyKey')=NEW.idempotency_key
    AND json_extract(c.payload_json,'$.userId')=NEW.user_id AND json_extract(c.payload_json,'$.amountCents')=NEW.amount_cents
    AND json_extract(c.payload_json,'$.campaign')=NEW.campaign);
END;
CREATE TRIGGER IF NOT EXISTS rig_tester_credit_extra_grant_ledger AFTER INSERT ON rig_tester_credit_extra_grants
BEGIN
 INSERT INTO rig_ledger(event_id,user_id,order_id,delta,created_at)
 VALUES('promo:tester-credit-extra:'||NEW.id,NEW.user_id,NULL,NEW.amount_cents,strftime('%Y-%m-%d %H:%M:%f',NEW.created_at/1000.0,'unixepoch'));
END;
CREATE TRIGGER IF NOT EXISTS rig_tester_credit_extra_grant_immutable_update BEFORE UPDATE ON rig_tester_credit_extra_grants
BEGIN SELECT RAISE(ABORT,'extra tester credit grants are immutable'); END;
CREATE TRIGGER IF NOT EXISTS rig_tester_credit_extra_grant_immutable_delete BEFORE DELETE ON rig_tester_credit_extra_grants
BEGIN SELECT RAISE(ABORT,'extra tester credit grants are immutable'); END;
CREATE TRIGGER IF NOT EXISTS rig_tester_credit_extra_ledger_guard BEFORE INSERT ON rig_ledger
WHEN NEW.event_id LIKE 'promo:tester-credit-extra:%'
BEGIN
 SELECT RAISE(ABORT,'extra tester credit ledger requires matching grant') WHERE NOT EXISTS(
  SELECT 1 FROM rig_tester_credit_extra_grants g WHERE NEW.event_id='promo:tester-credit-extra:'||g.id AND NEW.user_id=g.user_id
   AND NEW.order_id IS NULL AND NEW.delta=g.amount_cents AND g.amount_cents=500 AND g.slot=13 AND g.campaign='play-closed-20261125');
END;
CREATE TRIGGER IF NOT EXISTS rig_tester_credit_extra_ledger_immutable_update BEFORE UPDATE ON rig_ledger
WHEN OLD.event_id LIKE 'promo:tester-credit-extra:%' OR NEW.event_id LIKE 'promo:tester-credit-extra:%'
BEGIN SELECT RAISE(ABORT,'extra tester credit ledger is immutable'); END;
CREATE TRIGGER IF NOT EXISTS rig_tester_credit_extra_ledger_immutable_delete BEFORE DELETE ON rig_ledger
WHEN OLD.event_id LIKE 'promo:tester-credit-extra:%'
BEGIN SELECT RAISE(ABORT,'extra tester credit ledger is immutable'); END;
