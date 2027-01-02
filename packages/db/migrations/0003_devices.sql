-- A phone or browser that rings for one team member in one session. Only a digest of its join key is stored.
CREATE TABLE IF NOT EXISTS devices (
  scope TEXT NOT NULL REFERENCES sandboxes (id) ON DELETE CASCADE,
  staff TEXT NOT NULL,
  secret TEXT NOT NULL UNIQUE,
  target TEXT,
  seen BIGINT NOT NULL DEFAULT 0,
  PRIMARY KEY (scope, staff)
);
