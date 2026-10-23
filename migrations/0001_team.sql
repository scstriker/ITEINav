-- Apply after the unchanged CF-Navs schema.sql. Existing applications require review before enabling.
ALTER TABLE categories ADD COLUMN enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0,1));
ALTER TABLE categories ADD COLUMN access TEXT NOT NULL DEFAULT 'admin' CHECK(access IN ('all','admin'));
UPDATE categories SET access = CASE WHEN is_private = 0 THEN 'all' ELSE 'admin' END;
ALTER TABLE bookmarks ADD COLUMN network_type TEXT NOT NULL DEFAULT 'external' CHECK(network_type IN ('internal','external'));
ALTER TABLE bookmarks ADD COLUMN enabled INTEGER NOT NULL DEFAULT 0 CHECK(enabled IN (0,1));
ALTER TABLE bookmarks ADD COLUMN access TEXT NOT NULL DEFAULT 'admin' CHECK(access IN ('all','admin','restricted'));
ALTER TABLE bookmarks ADD COLUMN allowed_user_ids TEXT NOT NULL DEFAULT '[]';
ALTER TABLE bookmarks ADD COLUMN tags TEXT NOT NULL DEFAULT '[]';
ALTER TABLE bookmarks ADD COLUMN auth_mode TEXT NOT NULL DEFAULT 'separate' CHECK(auth_mode IN ('oidc','proxy','separate'));
ALTER TABLE bookmarks ADD COLUMN source_url TEXT NOT NULL DEFAULT '';
ALTER TABLE bookmarks ADD COLUMN deployment_notes TEXT NOT NULL DEFAULT '';
CREATE TABLE team_meta (id INTEGER PRIMARY KEY CHECK(id = 1), version INTEGER NOT NULL DEFAULT 0);
INSERT INTO team_meta(id, version) VALUES (1, 0);
-- A failed assertion aborts the entire D1 batch, including the mutation and its audit entry.
CREATE TABLE team_write_guard (id TEXT PRIMARY KEY, valid INTEGER NOT NULL CONSTRAINT team_version_match CHECK(valid = 1));
CREATE TABLE team_audit (id TEXT PRIMARY KEY, actor_id TEXT NOT NULL, action TEXT NOT NULL, version INTEGER NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE team_rate_limits (key TEXT PRIMARY KEY, count INTEGER NOT NULL, reset_at INTEGER NOT NULL);
