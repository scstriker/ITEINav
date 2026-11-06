-- Weekly web editions use one shared cover template. Content is maintained through the admin API.
CREATE TABLE IF NOT EXISTS radar_issues (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  year INTEGER NOT NULL CHECK (year BETWEEN 1000 AND 9999),
  week INTEGER NOT NULL CHECK (week BETWEEN 1 AND 53),
  url TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  UNIQUE (year, week)
);
