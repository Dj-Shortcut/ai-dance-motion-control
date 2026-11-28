-- Additive assistant connector login (OAuth 2.1 authorization code + PKCE).
-- Codes, access tokens and refresh tokens are stored only hashed. The existing
-- Sites identity remains the sole owner of a RIG wallet and jobs; a connector
-- grant is a read-only delegation that never reaches the native API.
CREATE TABLE IF NOT EXISTS rig_connector_codes (
 code_hash TEXT PRIMARY KEY CHECK(length(code_hash)=64),
 client_id TEXT NOT NULL CHECK(client_id IN('rig-connector-hosted','rig-connector-local')),
 redirect_uri TEXT NOT NULL CHECK(length(redirect_uri) BETWEEN 16 AND 200),
 site_id TEXT NOT NULL,
 subject_hash TEXT NOT NULL CHECK(length(subject_hash)=64),
 user_id TEXT NOT NULL CHECK(length(user_id)=38),
 challenge TEXT NOT NULL CHECK(length(challenge)=43),
 created_at INTEGER NOT NULL CHECK(created_at>=0),
 expires_at INTEGER NOT NULL CHECK(expires_at>created_at),
 consumed_at INTEGER,
 consumed_token_hash TEXT CHECK(consumed_token_hash IS NULL OR length(consumed_token_hash)=64),
 CHECK((consumed_at IS NULL AND consumed_token_hash IS NULL) OR (consumed_at IS NOT NULL AND consumed_token_hash IS NOT NULL)),
 FOREIGN KEY(site_id,subject_hash) REFERENCES rig_sites_identities(site_id,subject_hash)
);
CREATE INDEX IF NOT EXISTS rig_connector_codes_user ON rig_connector_codes(user_id,expires_at);
CREATE INDEX IF NOT EXISTS rig_connector_codes_expiry ON rig_connector_codes(expires_at);
CREATE TABLE IF NOT EXISTS rig_connector_grants (
 token_hash TEXT PRIMARY KEY CHECK(length(token_hash)=64),
 refresh_hash TEXT NOT NULL UNIQUE CHECK(length(refresh_hash)=64),
 client_id TEXT NOT NULL CHECK(client_id IN('rig-connector-hosted','rig-connector-local')),
 site_id TEXT NOT NULL,
 subject_hash TEXT NOT NULL CHECK(length(subject_hash)=64),
 user_id TEXT NOT NULL CHECK(length(user_id)=38),
 created_at INTEGER NOT NULL CHECK(created_at>=0),
 expires_at INTEGER NOT NULL CHECK(expires_at>created_at),
 refresh_expires_at INTEGER NOT NULL CHECK(refresh_expires_at>=expires_at),
 revoked_at INTEGER,
 replaced_by TEXT CHECK(replaced_by IS NULL OR length(replaced_by)=64),
 FOREIGN KEY(site_id,subject_hash) REFERENCES rig_sites_identities(site_id,subject_hash)
);
CREATE INDEX IF NOT EXISTS rig_connector_grants_user ON rig_connector_grants(user_id,refresh_expires_at);
CREATE INDEX IF NOT EXISTS rig_connector_grants_hour ON rig_connector_grants(user_id,created_at);
CREATE INDEX IF NOT EXISTS rig_connector_grants_expiry ON rig_connector_grants(refresh_expires_at);
-- A failed claim must roll back the whole D1 batch, including code consumption
-- and refresh-token rotation.
CREATE TABLE IF NOT EXISTS rig_connector_assertions (value INTEGER NOT NULL CHECK(value=1));
