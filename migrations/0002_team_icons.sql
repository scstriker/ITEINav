-- Optional D1 icon storage for deployments without an R2 subscription.
CREATE TABLE IF NOT EXISTS team_icons (
  id TEXT PRIMARY KEY,
  content_type TEXT NOT NULL,
  body_base64 TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
