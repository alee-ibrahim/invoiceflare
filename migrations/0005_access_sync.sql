-- Cloudflare Access sync (src/server/access-sync.ts): one row, the state of the
-- app-managed Access policy whose include list is every member and admin.
CREATE TABLE access_sync (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  -- The reusable Access policy the app manages.
  policy_id TEXT,
  -- JSON array of the emails the policy held after the last successful sync.
  synced_emails TEXT NOT NULL DEFAULT '[]',
  synced_at INTEGER,
  last_attempt_at INTEGER,
  -- Why the last attempt failed; NULL when it succeeded.
  last_error TEXT
);
