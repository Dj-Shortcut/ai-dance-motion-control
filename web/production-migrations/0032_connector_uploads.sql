-- Single-use upload tickets for the Claude "make a video" panel. Only a hash
-- of each ticket is stored. A ticket is bound to one user, the connector grant
-- that issued it, one file (type, size, SHA-256) and, for a clip, its fragment.
-- It expires after ten minutes and creates at most one private asset.
CREATE TABLE IF NOT EXISTS rig_connector_uploads (
 ticket_hash TEXT PRIMARY KEY CHECK(length(ticket_hash)=64),
 site_id TEXT NOT NULL,
 subject_hash TEXT NOT NULL CHECK(length(subject_hash)=64),
 user_id TEXT NOT NULL CHECK(length(user_id)=38),
 grant_hash TEXT NOT NULL CHECK(length(grant_hash)=64),
 kind TEXT NOT NULL CHECK(kind IN('image','video')),
 content_type TEXT NOT NULL CHECK(content_type IN('image/jpeg','image/png','image/webp','video/mp4','video/webm','video/quicktime')),
 size INTEGER NOT NULL CHECK(size BETWEEN 1 AND 16777216),
 sha256 TEXT NOT NULL CHECK(length(sha256)=64),
 duration_seconds INTEGER CHECK(duration_seconds IS NULL OR duration_seconds BETWEEN 3 AND 30),
 start_millis INTEGER CHECK(start_millis IS NULL OR start_millis BETWEEN 0 AND 3600000),
 keep_sound INTEGER CHECK(keep_sound IS NULL OR keep_sound IN(0,1)),
 created_at INTEGER NOT NULL CHECK(created_at>=0),
 expires_at INTEGER NOT NULL CHECK(expires_at>created_at),
 used_at INTEGER,
 CHECK((kind='image' AND duration_seconds IS NULL AND start_millis IS NULL AND keep_sound IS NULL) OR (kind='video' AND duration_seconds IS NOT NULL AND start_millis IS NOT NULL AND keep_sound IS NOT NULL)),
 FOREIGN KEY(site_id,subject_hash) REFERENCES rig_sites_identities(site_id,subject_hash)
);
CREATE INDEX IF NOT EXISTS rig_connector_uploads_user ON rig_connector_uploads(user_id,created_at);
CREATE INDEX IF NOT EXISTS rig_connector_uploads_expiry ON rig_connector_uploads(expires_at);
