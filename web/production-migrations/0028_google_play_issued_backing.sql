-- Exact live Google Play credit provenance for resource/provider admission.
-- Run only after 0018 and with zero existing Google credit claims; this
-- installation neither backfills an old purchase nor credits any wallet.
CREATE TABLE IF NOT EXISTS rig_google_play_issued_backing (
 token_hash TEXT PRIMARY KEY NOT NULL REFERENCES rig_google_play_credit_claims(token_hash)
  CHECK(length(token_hash)=64 AND token_hash NOT GLOB '*[^0-9a-f]*'),
 intent_id TEXT NOT NULL UNIQUE REFERENCES rig_google_play_credit_claims(intent_id) CHECK(length(intent_id)=36),
 user_id TEXT NOT NULL CHECK(length(user_id)=38),
 credit_cents INTEGER NOT NULL CHECK(typeof(credit_cents)='integer' AND credit_cents IN (500,1000,2500)),
 created_at INTEGER NOT NULL CHECK(typeof(created_at)='integer' AND created_at>=0)
);
CREATE TRIGGER rig_google_play_backing_proof_guard BEFORE INSERT ON rig_google_play_issued_backing
BEGIN
 SELECT RAISE(ABORT,'Google credit backing requires exact live issued proof') WHERE
  NOT EXISTS(SELECT 1 FROM rig_payment_environment WHERE id=1 AND mode='live')
  OR NOT EXISTS(SELECT 1 FROM rig_production_tenant WHERE id=1 AND mode='live' AND site_id='appgprj_6aeec13b50448191b88da670dac8aa98')
  OR NOT EXISTS(SELECT 1 FROM rig_google_play_credit_claims c
   JOIN rig_google_play_intents i ON i.id=c.intent_id AND i.user_id=c.user_id AND i.credit_cents=c.credit_cents
   JOIN rig_google_play_receipts r ON r.token_hash=c.token_hash AND r.intent_id=i.id AND r.user_id=i.user_id
    AND r.product_id=i.product_id AND r.credit_cents=i.credit_cents AND r.account_id=i.account_id
    AND r.package_name=i.package_name AND r.mode=i.mode
   JOIN rig_ledger l ON l.event_id='google-play:'||c.token_hash AND l.user_id=c.user_id AND l.delta=c.credit_cents AND l.order_id IS NULL
   WHERE c.token_hash=NEW.token_hash AND c.intent_id=NEW.intent_id AND c.user_id=NEW.user_id
    AND c.credit_cents=NEW.credit_cents AND c.created_at=NEW.created_at
    AND i.mode='live' AND i.package_name='dev.andyarijs.rig'
    AND r.purchase_state='PURCHASED' AND r.refundable_quantity=1
    AND r.state IN ('verified','credited') AND r.refund_attempted_at IS NULL
    AND json_extract(c.finance_json,'$.version')=1 AND json_extract(c.finance_json,'$.source')='google_order_v1'
    AND json_extract(c.finance_json,'$.mode')='live' AND json_extract(c.finance_json,'$.currency')='EUR'
    AND json_extract(c.finance_json,'$.state')='PROCESSED' AND json_extract(c.finance_json,'$.productId')=i.product_id
    AND json_extract(c.finance_json,'$.orderId')=r.google_order_id AND json_type(c.finance_json,'$.licenseTest') IS NULL
    AND json_extract(c.finance_json,'$.developerRevenueInBuyerCurrency.currencyCode')='EUR'
    AND json_type(c.finance_json,'$.developerRevenueInBuyerCurrency.units')='text'
    AND length(json_extract(c.finance_json,'$.developerRevenueInBuyerCurrency.units')) BETWEEN 1 AND 9
    AND json_extract(c.finance_json,'$.developerRevenueInBuyerCurrency.units') NOT GLOB '*[^0-9]*'
    AND json_type(c.finance_json,'$.developerRevenueInBuyerCurrency.nanos')='integer'
    AND json_extract(c.finance_json,'$.developerRevenueInBuyerCurrency.nanos') BETWEEN 0 AND 999999999
    AND CAST(json_extract(c.finance_json,'$.developerRevenueInBuyerCurrency.units') AS INTEGER)*1000000000
      +json_extract(c.finance_json,'$.developerRevenueInBuyerCurrency.nanos')>=c.credit_cents*10000000
    AND NOT EXISTS(SELECT 1 FROM rig_google_play_reversals v WHERE v.token_hash=c.token_hash)
    AND NOT EXISTS(SELECT 1 FROM rig_ledger v WHERE v.event_id='google-play-reversal:'||c.token_hash));
END;
CREATE TRIGGER rig_google_play_backing_credit_ledger AFTER INSERT ON rig_ledger
WHEN NEW.event_id LIKE 'google-play:%' AND EXISTS(SELECT 1 FROM rig_payment_environment WHERE id=1 AND mode='live')
BEGIN
 INSERT INTO rig_google_play_issued_backing(token_hash,intent_id,user_id,credit_cents,created_at)
 SELECT c.token_hash,c.intent_id,c.user_id,c.credit_cents,c.created_at FROM rig_google_play_credit_claims c
 WHERE NEW.event_id='google-play:'||c.token_hash AND NEW.user_id=c.user_id AND NEW.delta=c.credit_cents AND NEW.order_id IS NULL;
END;
CREATE TRIGGER rig_google_play_backing_proof_update BEFORE UPDATE ON rig_google_play_issued_backing
BEGIN
 SELECT RAISE(ABORT,'Google credit backing is immutable');
END;
CREATE TRIGGER rig_google_play_backing_proof_delete BEFORE DELETE ON rig_google_play_issued_backing
BEGIN
 SELECT RAISE(ABORT,'Google credit backing is immutable');
END;
CREATE TRIGGER rig_google_play_backing_claim_update BEFORE UPDATE ON rig_google_play_credit_claims
BEGIN
 SELECT RAISE(ABORT,'Google credit claims are immutable');
END;
CREATE TRIGGER rig_google_play_backing_claim_delete BEFORE DELETE ON rig_google_play_credit_claims
BEGIN
 SELECT RAISE(ABORT,'Google credit claims are immutable');
END;
CREATE TRIGGER rig_google_play_backing_reversal_update BEFORE UPDATE ON rig_google_play_reversals
BEGIN SELECT RAISE(ABORT,'Google credit reversals are immutable'); END;
CREATE TRIGGER rig_google_play_backing_reversal_delete BEFORE DELETE ON rig_google_play_reversals
BEGIN SELECT RAISE(ABORT,'Google credit reversals are immutable'); END;
CREATE TRIGGER rig_google_play_backing_ledger_update BEFORE UPDATE ON rig_ledger
WHEN OLD.event_id LIKE 'google-play:%' OR OLD.event_id LIKE 'google-play-reversal:%'
 OR NEW.event_id LIKE 'google-play:%' OR NEW.event_id LIKE 'google-play-reversal:%'
BEGIN SELECT RAISE(ABORT,'Google credit ledger is immutable'); END;
CREATE TRIGGER rig_google_play_backing_ledger_delete BEFORE DELETE ON rig_ledger
WHEN OLD.event_id LIKE 'google-play:%' OR OLD.event_id LIKE 'google-play-reversal:%'
BEGIN SELECT RAISE(ABORT,'Google credit ledger is immutable'); END;
