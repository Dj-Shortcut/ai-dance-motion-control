-- Store review is disabled on installation. Provision one NEW customer identity
-- and a zero-credit wallet separately; this migration grants nothing.
CREATE TABLE IF NOT EXISTS rig_play_review_account (
 id INTEGER PRIMARY KEY CHECK(id=1), enabled INTEGER NOT NULL DEFAULT 0 CHECK(enabled IN(0,1)),
 user_id TEXT UNIQUE, subject_hash TEXT UNIQUE, username TEXT,
 credential_sha256 TEXT, credential_version INTEGER NOT NULL DEFAULT 1 CHECK(credential_version>0),
 CHECK(enabled=0 OR (length(user_id)=38 AND length(subject_hash)=64 AND length(username) BETWEEN 3 AND 80 AND length(credential_sha256)=64))
);
INSERT OR IGNORE INTO rig_play_review_account(id,enabled) VALUES(1,0);
CREATE TABLE IF NOT EXISTS rig_play_review_login_limit (
 id INTEGER PRIMARY KEY CHECK(id=1),window_start INTEGER NOT NULL,requests INTEGER NOT NULL CHECK(requests>0)
);
CREATE TABLE IF NOT EXISTS rig_play_review_login_codes (
 code_hash TEXT PRIMARY KEY,credential_version INTEGER NOT NULL,credential_sha256 TEXT NOT NULL,
 FOREIGN KEY(code_hash) REFERENCES rig_native_login_codes(code_hash) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS rig_play_review_sessions (
 token_hash TEXT PRIMARY KEY,credential_version INTEGER NOT NULL,credential_sha256 TEXT NOT NULL,
 FOREIGN KEY(token_hash) REFERENCES rig_native_sessions(token_hash) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS rig_play_review_credentials (
 credential_id TEXT PRIMARY KEY,
 user_id TEXT NOT NULL CHECK(length(user_id)=38),
 public_key TEXT NOT NULL,
 user_handle TEXT NOT NULL,
 counter INTEGER NOT NULL CHECK(counter BETWEEN 0 AND 9007199254740991),
 device_type TEXT NOT NULL CHECK(device_type IN ('singleDevice','multiDevice')),
 backed_up INTEGER NOT NULL CHECK(backed_up IN (0,1)),
 transports_json TEXT NOT NULL,
 label TEXT NOT NULL,
 fingerprint TEXT NOT NULL CHECK(length(fingerprint)=64),
 state TEXT NOT NULL CHECK(state IN ('active','revoked')),
 created_at INTEGER NOT NULL,
 activated_at INTEGER NOT NULL,
 last_verified_at INTEGER,
 revoked_at INTEGER,
 native_session_hash TEXT NOT NULL CHECK(length(native_session_hash)=64),
 UNIQUE(user_id,native_session_hash),
 FOREIGN KEY(native_session_hash) REFERENCES rig_native_sessions(token_hash) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS rig_play_review_security_challenges (
 id TEXT PRIMARY KEY,
 user_id TEXT NOT NULL CHECK(length(user_id)=38),
 operation TEXT NOT NULL CHECK(operation IN ('registration','customer-generation')),
 challenge TEXT NOT NULL UNIQUE,
 payload_hash TEXT NOT NULL CHECK(length(payload_hash)=64),
 payload_json TEXT NOT NULL,
 quote_id TEXT,
 idempotency_key TEXT,
 quote_model TEXT,
 quote_input_json TEXT,
 quote_price_cents INTEGER,
 quote_pricing_version TEXT,
 quote_duration_seconds REAL,
 quote_expires_at INTEGER,
 label TEXT,
 created_at INTEGER NOT NULL,
 expires_at INTEGER NOT NULL CHECK(expires_at>created_at),
 attempted_at INTEGER,
 used_at INTEGER,
 use_token TEXT UNIQUE,
 credential_id TEXT,
 verified_counter INTEGER,
 native_session_hash TEXT NOT NULL CHECK(length(native_session_hash)=64),
 CHECK(operation='registration' OR (
  quote_id IS NOT NULL AND idempotency_key IS NOT NULL AND quote_model IS NOT NULL
  AND quote_input_json IS NOT NULL AND quote_price_cents>0
  AND quote_pricing_version IS NOT NULL AND quote_duration_seconds BETWEEN 3 AND 30
  AND quote_expires_at IS NOT NULL)),
 FOREIGN KEY(native_session_hash) REFERENCES rig_native_sessions(token_hash) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS rig_play_review_security_expiry ON rig_play_review_security_challenges(native_session_hash,expires_at);
CREATE VIEW IF NOT EXISTS rig_customer_generation_credentials AS
 SELECT *,'' AS native_session_hash FROM rig_customer_credentials UNION ALL SELECT * FROM rig_play_review_credentials;
CREATE VIEW IF NOT EXISTS rig_customer_generation_challenges AS
 SELECT *,'' AS native_session_hash FROM rig_customer_security_challenges UNION ALL SELECT * FROM rig_play_review_security_challenges;
DROP TRIGGER IF EXISTS rig_customer_generation_verification;
CREATE TRIGGER rig_customer_generation_verification
BEFORE INSERT ON rig_generation_jobs
WHEN EXISTS(SELECT 1 FROM rig_customer_security_policy WHERE id=1 AND enabled=1)
 AND EXISTS(SELECT 1 FROM rig_generation_quotes WHERE id=NEW.quote_id AND user_id=NEW.user_id AND funding_kind='credits')
BEGIN
 SELECT RAISE(ABORT,'Customer generation requires verified passkey')
 WHERE NOT EXISTS(
  SELECT 1 FROM rig_customer_generation_challenges c
  JOIN rig_customer_generation_credentials k ON k.user_id=c.user_id AND k.credential_id=c.credential_id AND k.native_session_hash=c.native_session_hash
  JOIN rig_generation_quotes q ON q.id=c.quote_id AND q.user_id=c.user_id AND q.funding_kind='credits'
  WHERE (c.native_session_hash='' OR EXISTS(SELECT 1 FROM rig_play_review_sessions r JOIN rig_native_sessions n ON n.token_hash=r.token_hash JOIN rig_play_review_account a ON a.id=1
    WHERE r.token_hash=c.native_session_hash AND n.user_id=c.user_id AND n.revoked_at IS NULL AND n.expires_at>NEW.created_at
     AND a.enabled=1 AND a.user_id=n.user_id AND a.subject_hash=n.subject_hash AND r.credential_version=a.credential_version AND r.credential_sha256=a.credential_sha256))
   AND c.operation='customer-generation' AND c.user_id=NEW.user_id AND c.quote_id=NEW.quote_id
   AND c.idempotency_key=NEW.idempotency_key
   AND json_valid(c.payload_json) AND json_extract(c.payload_json,'$.quoteId')=NEW.quote_id
   AND json_extract(c.payload_json,'$.idempotencyKey')=NEW.idempotency_key
   AND q.model=c.quote_model AND q.input_json=c.quote_input_json AND q.price_cents=c.quote_price_cents AND NEW.price_cents=q.price_cents
   AND q.pricing_version=c.quote_pricing_version AND q.duration_seconds=c.quote_duration_seconds
   AND q.expires_at=c.quote_expires_at AND q.expires_at>NEW.created_at
   AND c.used_at IS NOT NULL AND c.use_token IS NOT NULL AND c.attempted_at IS NULL
   AND c.used_at=NEW.created_at AND c.expires_at>NEW.created_at
   AND k.state='active' AND k.counter=c.verified_counter
   AND EXISTS(SELECT 1 FROM rig_sites_identities s
    WHERE s.site_id='appgprj_6aeec13b50448191b88da670dac8aa98' AND s.user_id=c.user_id)
   AND EXISTS(SELECT 1 FROM rig_customer_security_audit a
    WHERE a.user_id=c.user_id AND a.challenge_id=c.id AND a.credential_id=c.credential_id
     AND a.event='verification-consumed' AND a.operation='customer-generation' AND a.payload_hash=c.payload_hash)
 );
END;

-- Disable/rotation also fences already-issued tickets and sessions, including a
-- proof prepared immediately before the administrator revoked the account.
CREATE TRIGGER IF NOT EXISTS rig_play_review_revoke
AFTER UPDATE ON rig_play_review_account
WHEN OLD.enabled<>NEW.enabled OR OLD.user_id IS NOT NEW.user_id OR OLD.subject_hash IS NOT NEW.subject_hash
 OR OLD.username IS NOT NEW.username OR OLD.credential_sha256 IS NOT NEW.credential_sha256 OR OLD.credential_version<>NEW.credential_version
BEGIN
 UPDATE rig_native_sessions SET revoked_at=COALESCE(revoked_at,0)
 WHERE token_hash IN(SELECT token_hash FROM rig_play_review_sessions);
 DELETE FROM rig_native_login_codes WHERE code_hash IN(SELECT code_hash FROM rig_play_review_login_codes);
END;
