-- Twelve owner-approved voucher identities, sharing the existing EUR65 campaign.
-- Hash rotations retain immutable evidence and never reserve a second slot.
-- Installation creates no voucher, credit or provider request.
CREATE TABLE IF NOT EXISTS rig_tester_credit_code_issues (
 id TEXT PRIMARY KEY CHECK(length(id)=36),
 idempotency_key TEXT NOT NULL UNIQUE CHECK(length(idempotency_key)=36),
 code_id TEXT NOT NULL CHECK(length(code_id)=36),
 version INTEGER NOT NULL CHECK(version>=1),
 code_hash TEXT NOT NULL UNIQUE CHECK(length(code_hash)=64 AND code_hash NOT GLOB '*[^0-9a-f]*'),
 campaign TEXT NOT NULL CHECK(campaign='play-closed-20261125'),
 site_id TEXT NOT NULL CHECK(site_id='appgprj_6aeec13b50448191b88da670dac8aa98'),
 owner_id TEXT NOT NULL CHECK(length(owner_id)=38),
 amount_cents INTEGER NOT NULL CHECK(amount_cents=500),
 request_hash TEXT NOT NULL CHECK(length(request_hash)=64),
 security_challenge_id TEXT NOT NULL UNIQUE,
 payload_hash TEXT NOT NULL CHECK(length(payload_hash)=64),
 created_at INTEGER NOT NULL CHECK(created_at>=0),
 UNIQUE(code_id,version)
);
CREATE TABLE IF NOT EXISTS rig_tester_credit_code_redemptions (
 id TEXT PRIMARY KEY CHECK(length(id)=36),
 code_id TEXT NOT NULL UNIQUE CHECK(length(code_id)=36),
 issue_id TEXT NOT NULL UNIQUE REFERENCES rig_tester_credit_code_issues(id),
 campaign TEXT NOT NULL CHECK(campaign='play-closed-20261125'),
 site_id TEXT NOT NULL CHECK(site_id='appgprj_6aeec13b50448191b88da670dac8aa98'),
 user_id TEXT NOT NULL CHECK(length(user_id)=38),
 amount_cents INTEGER NOT NULL CHECK(amount_cents=500),
 created_at INTEGER NOT NULL CHECK(created_at>=0),
 UNIQUE(campaign,user_id)
);
CREATE TRIGGER IF NOT EXISTS rig_tester_code_issue_guard BEFORE INSERT ON rig_tester_credit_code_issues
BEGIN
 SELECT RAISE(ABORT,'tester code requires an available slot and fresh owner proof') WHERE
  NOT EXISTS(SELECT 1 FROM rig_payment_environment WHERE id=1 AND mode='live')
  OR NOT EXISTS(SELECT 1 FROM rig_production_tenant WHERE id=1 AND mode='live' AND site_id=NEW.site_id)
  OR NOT EXISTS(SELECT 1 FROM rig_sites_identities WHERE site_id=NEW.site_id AND user_id=NEW.owner_id)
  OR EXISTS(SELECT 1 FROM rig_frozen_accounts WHERE user_id=NEW.owner_id)
  OR EXISTS(SELECT 1 FROM rig_tester_credit_code_redemptions WHERE code_id=NEW.code_id)
  OR NEW.version<>(SELECT COALESCE(MAX(version),0)+1 FROM rig_tester_credit_code_issues WHERE code_id=NEW.code_id)
  OR EXISTS(SELECT 1 FROM rig_tester_credit_code_issues WHERE code_id=NEW.code_id
   AND (site_id<>NEW.site_id OR owner_id<>NEW.owner_id OR campaign<>NEW.campaign OR created_at>NEW.created_at))
  OR (NEW.version=1 AND ((SELECT COUNT(DISTINCT code_id) FROM rig_tester_credit_code_issues)>=12
   OR (SELECT COUNT(*) FROM rig_tester_credit_grants)+(SELECT COUNT(*) FROM rig_tester_credit_extra_grants)
     +(SELECT COUNT(DISTINCT code_id) FROM rig_tester_credit_code_issues)>=13))
  OR NOT EXISTS(SELECT 1 FROM rig_owner_security_challenges_v2 c JOIN rig_owner_credentials k
   ON k.owner_id=c.owner_id AND k.credential_id=c.credential_id
   WHERE c.id=NEW.security_challenge_id AND c.owner_id=NEW.owner_id AND c.operation='tester-code-issue'
    AND c.payload_hash=NEW.payload_hash AND c.used_at=NEW.created_at AND c.use_token IS NOT NULL
    AND c.verified_counter=k.counter AND k.state='active' AND c.expires_at>NEW.created_at
    AND json_valid(c.payload_json) AND json_extract(c.payload_json,'$.idempotencyKey')=NEW.idempotency_key
    AND json_extract(c.payload_json,'$.codeId')=NEW.code_id AND json_extract(c.payload_json,'$.codeHash')=NEW.code_hash
    AND json_extract(c.payload_json,'$.amountCents')=NEW.amount_cents AND json_extract(c.payload_json,'$.campaign')=NEW.campaign);
END;
CREATE TRIGGER IF NOT EXISTS rig_tester_code_issue_immutable_update BEFORE UPDATE ON rig_tester_credit_code_issues
BEGIN SELECT RAISE(ABORT,'tester code issues are immutable'); END;
CREATE TRIGGER IF NOT EXISTS rig_tester_code_issue_immutable_delete BEFORE DELETE ON rig_tester_credit_code_issues
BEGIN SELECT RAISE(ABORT,'tester code issues are immutable'); END;
CREATE TRIGGER IF NOT EXISTS rig_tester_code_redemption_guard BEFORE INSERT ON rig_tester_credit_code_redemptions
BEGIN
 SELECT RAISE(ABORT,'tester code redemption requires a current code and eligible identity') WHERE
  NOT EXISTS(SELECT 1 FROM rig_payment_environment WHERE id=1 AND mode='live')
  OR NOT EXISTS(SELECT 1 FROM rig_production_tenant WHERE id=1 AND mode='live' AND site_id=NEW.site_id)
  OR NOT EXISTS(SELECT 1 FROM rig_sites_identities WHERE site_id=NEW.site_id AND user_id=NEW.user_id)
  OR EXISTS(SELECT 1 FROM rig_frozen_accounts WHERE user_id=NEW.user_id)
  OR EXISTS(SELECT 1 FROM rig_play_review_account WHERE user_id=NEW.user_id)
  OR EXISTS(SELECT 1 FROM rig_tester_credit_grants WHERE user_id=NEW.user_id)
  OR EXISTS(SELECT 1 FROM rig_tester_credit_extra_grants WHERE user_id=NEW.user_id)
  OR NOT EXISTS(SELECT 1 FROM rig_tester_credit_code_issues i
   WHERE i.id=NEW.issue_id AND i.code_id=NEW.code_id AND i.site_id=NEW.site_id AND i.campaign=NEW.campaign
    AND i.amount_cents=NEW.amount_cents AND i.owner_id<>NEW.user_id AND i.created_at<=NEW.created_at
    AND NOT EXISTS(SELECT 1 FROM rig_frozen_accounts WHERE user_id=i.owner_id)
    AND NOT EXISTS(SELECT 1 FROM rig_tester_credit_code_issues newer WHERE newer.code_id=i.code_id AND newer.version>i.version));
END;
CREATE TRIGGER IF NOT EXISTS rig_tester_code_redemption_ledger AFTER INSERT ON rig_tester_credit_code_redemptions
BEGIN
 INSERT INTO rig_ledger(event_id,user_id,order_id,delta,created_at)
 VALUES('promo:tester-code:'||NEW.code_id,NEW.user_id,NULL,NEW.amount_cents,strftime('%Y-%m-%d %H:%M:%f',NEW.created_at/1000.0,'unixepoch'));
END;
CREATE TRIGGER IF NOT EXISTS rig_tester_code_redemption_immutable_update BEFORE UPDATE ON rig_tester_credit_code_redemptions
BEGIN SELECT RAISE(ABORT,'tester code redemptions are immutable'); END;
CREATE TRIGGER IF NOT EXISTS rig_tester_code_redemption_immutable_delete BEFORE DELETE ON rig_tester_credit_code_redemptions
BEGIN SELECT RAISE(ABORT,'tester code redemptions are immutable'); END;
CREATE TRIGGER IF NOT EXISTS rig_tester_code_ledger_guard BEFORE INSERT ON rig_ledger
WHEN NEW.event_id LIKE 'promo:tester-code:%'
BEGIN
 SELECT RAISE(ABORT,'tester code ledger requires matching redemption') WHERE NOT EXISTS(
  SELECT 1 FROM rig_tester_credit_code_redemptions r JOIN rig_tester_credit_code_issues i ON i.id=r.issue_id AND i.code_id=r.code_id
  WHERE NEW.event_id='promo:tester-code:'||r.code_id AND NEW.user_id=r.user_id AND NEW.order_id IS NULL
   AND NEW.delta=500 AND r.amount_cents=500 AND r.campaign='play-closed-20261125' AND i.amount_cents=500);
END;
CREATE TRIGGER IF NOT EXISTS rig_tester_code_ledger_immutable_update BEFORE UPDATE ON rig_ledger
WHEN OLD.event_id LIKE 'promo:tester-code:%' OR NEW.event_id LIKE 'promo:tester-code:%'
BEGIN SELECT RAISE(ABORT,'tester code ledger is immutable'); END;
CREATE TRIGGER IF NOT EXISTS rig_tester_code_ledger_immutable_delete BEFORE DELETE ON rig_ledger
WHEN OLD.event_id LIKE 'promo:tester-code:%'
BEGIN SELECT RAISE(ABORT,'tester code ledger is immutable'); END;
CREATE TRIGGER IF NOT EXISTS rig_tester_code_manual_campaign_guard BEFORE INSERT ON rig_tester_credit_grants
BEGIN
 SELECT RAISE(ABORT,'tester campaign budget reserved or account already credited') WHERE
  (SELECT COUNT(*) FROM rig_tester_credit_grants)+(SELECT COUNT(*) FROM rig_tester_credit_extra_grants)
   +(SELECT COUNT(DISTINCT code_id) FROM rig_tester_credit_code_issues)>=13
  OR EXISTS(SELECT 1 FROM rig_tester_credit_code_redemptions WHERE user_id=NEW.user_id);
END;
CREATE TRIGGER IF NOT EXISTS rig_tester_code_extra_campaign_guard BEFORE INSERT ON rig_tester_credit_extra_grants
BEGIN
 SELECT RAISE(ABORT,'tester campaign budget reserved or account already credited') WHERE
  (SELECT COUNT(*) FROM rig_tester_credit_grants)+(SELECT COUNT(*) FROM rig_tester_credit_extra_grants)
   +(SELECT COUNT(DISTINCT code_id) FROM rig_tester_credit_code_issues)>=13
  OR EXISTS(SELECT 1 FROM rig_tester_credit_code_redemptions WHERE user_id=NEW.user_id);
END;
