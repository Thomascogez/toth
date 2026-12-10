CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY,
  thread_id TEXT NOT NULL,
  -- The Message-ID header, without angle brackets; null when the message has none.
  internet_message_id TEXT,
  sender TEXT NOT NULL,
  recipient TEXT NOT NULL,
  subject TEXT NOT NULL,
  snippet TEXT NOT NULL,
  text TEXT,
  html TEXT,
  received_at TEXT NOT NULL,
  read INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS messages_received_at ON messages (received_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS messages_unread ON messages (received_at DESC, id DESC) WHERE read = 0;
CREATE INDEX IF NOT EXISTS messages_thread ON messages (thread_id, received_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS messages_internet_message_id ON messages (internet_message_id)
  WHERE internet_message_id IS NOT NULL;

-- The Message-IDs each message names in In-Reply-To and References.
CREATE TABLE IF NOT EXISTS message_references (
  message_id TEXT NOT NULL REFERENCES messages (id) ON DELETE CASCADE,
  referenced TEXT NOT NULL,
  PRIMARY KEY (message_id, referenced)
) WITHOUT ROWID;

CREATE INDEX IF NOT EXISTS message_references_referenced ON message_references (referenced);

CREATE TABLE IF NOT EXISTS attachments (
  id TEXT PRIMARY KEY,
  message_id TEXT NOT NULL REFERENCES messages (id) ON DELETE CASCADE,
  filename TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size INTEGER NOT NULL,
  key TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS attachments_message ON attachments (message_id);
