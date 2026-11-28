-- Only the verified provider subject digest is retained. Balances and jobs
-- continue to belong to the canonical Sites identity.
CREATE TABLE IF NOT EXISTS rig_social_identities (
 site_id TEXT NOT NULL,
 provider TEXT NOT NULL CHECK(provider IN ('google','apple')),
 provider_subject_hash TEXT NOT NULL CHECK(length(provider_subject_hash)=64),
 subject_hash TEXT NOT NULL CHECK(length(subject_hash)=64),
 created_at INTEGER NOT NULL CHECK(created_at>=0),
 PRIMARY KEY(site_id,provider,provider_subject_hash),
 UNIQUE(site_id,subject_hash,provider),
 FOREIGN KEY(site_id,subject_hash) REFERENCES rig_sites_identities(site_id,subject_hash) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS rig_social_sessions (
 token_hash TEXT PRIMARY KEY CHECK(length(token_hash)=64),
 site_id TEXT NOT NULL,
 provider TEXT NOT NULL,
 provider_subject_hash TEXT NOT NULL,
 created_at INTEGER NOT NULL CHECK(created_at>=0),
 expires_at INTEGER NOT NULL CHECK(expires_at>created_at),
 FOREIGN KEY(site_id,provider,provider_subject_hash) REFERENCES rig_social_identities(site_id,provider,provider_subject_hash) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS rig_social_link_challenges (
 site_id TEXT NOT NULL,
 subject_hash TEXT NOT NULL,
 provider TEXT NOT NULL CHECK(provider IN ('apple','google')),
 state_hash TEXT NOT NULL CHECK(length(state_hash)=64),
 challenge TEXT NOT NULL UNIQUE,
 credential_id TEXT NOT NULL,
 expires_at INTEGER NOT NULL,
 PRIMARY KEY(site_id,subject_hash),
 FOREIGN KEY(site_id,subject_hash) REFERENCES rig_sites_identities(site_id,subject_hash) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS rig_social_sessions_expiry ON rig_social_sessions(site_id,expires_at);
