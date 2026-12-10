CREATE TABLE IF NOT EXISTS inboxes (
  id TEXT PRIMARY KEY,
  domain TEXT NOT NULL,
  username TEXT NOT NULL,
  name TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (domain, username)
);
