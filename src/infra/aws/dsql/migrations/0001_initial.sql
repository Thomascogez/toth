-- Plain PostgreSQL, valid on Aurora DSQL: Alchemy creates each index ASYNC there
-- itself. DSQL has no foreign keys, so none are declared; JSON stays in text.

-- The inbox directory: one row per inbox, looked up by address for every inbound message.
CREATE TABLE IF NOT EXISTS inboxes (
  id text PRIMARY KEY,
  domain text NOT NULL,
  username text NOT NULL,
  name text NOT NULL,
  created_at text NOT NULL,
  -- Bumped by every write to the inbox's messages, so concurrent writes to one inbox conflict.
  version bigint NOT NULL DEFAULT 0,
  UNIQUE (domain, username)
);

CREATE TABLE IF NOT EXISTS messages (
  inbox_id text NOT NULL,
  id text NOT NULL,
  thread_id text NOT NULL,
  -- The Message-ID header, without angle brackets; null when the message has none.
  internet_message_id text,
  -- 'received' or 'sent'.
  direction text NOT NULL,
  -- JSON: the sender as { address, name }, then each list of recipients as an array of those.
  sender text NOT NULL,
  to_addresses text NOT NULL,
  cc_addresses text NOT NULL,
  reply_to_addresses text NOT NULL,
  subject text NOT NULL,
  snippet text NOT NULL,
  text text,
  html text,
  received_at text NOT NULL,
  read boolean NOT NULL DEFAULT false,
  PRIMARY KEY (inbox_id, id)
);

CREATE INDEX IF NOT EXISTS messages_received_at ON messages (inbox_id, received_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS messages_unread ON messages (inbox_id, read, received_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS messages_thread ON messages (inbox_id, thread_id, received_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS messages_internet_message_id ON messages (inbox_id, internet_message_id);

-- The Message-IDs each message names in References and In-Reply-To, in that order by position.
CREATE TABLE IF NOT EXISTS message_references (
  inbox_id text NOT NULL,
  message_id text NOT NULL,
  referenced text NOT NULL,
  position integer NOT NULL,
  PRIMARY KEY (inbox_id, message_id, referenced)
);

CREATE INDEX IF NOT EXISTS message_references_referenced ON message_references (inbox_id, referenced);

CREATE TABLE IF NOT EXISTS attachments (
  inbox_id text NOT NULL,
  id text NOT NULL,
  message_id text NOT NULL,
  filename text NOT NULL,
  mime_type text NOT NULL,
  size integer NOT NULL,
  key text NOT NULL,
  PRIMARY KEY (inbox_id, id)
);

CREATE INDEX IF NOT EXISTS attachments_message ON attachments (inbox_id, message_id);
