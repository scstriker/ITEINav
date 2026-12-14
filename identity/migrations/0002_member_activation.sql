CREATE TABLE member_pending (
  user_id TEXT PRIMARY KEY REFERENCES "user"(id) ON DELETE CASCADE
);

CREATE TABLE member_mail_challenge (
  user_id TEXT PRIMARY KEY REFERENCES "user"(id) ON DELETE CASCADE,
  id TEXT NOT NULL UNIQUE,
  purpose TEXT NOT NULL CHECK (purpose IN ('activation', 'recovery')),
  email TEXT NOT NULL,
  digest TEXT NOT NULL,
  issued_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  completed_by TEXT
);

CREATE TABLE member_mail_rate (
  key TEXT PRIMARY KEY,
  attempts INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX member_mail_rate_expiry ON member_mail_rate (expires_at);
