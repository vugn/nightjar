CREATE TABLE IF NOT EXISTS sandboxes (
  id TEXT PRIMARY KEY,
  created BIGINT NOT NULL,
  expires BIGINT NOT NULL,
  target TEXT,
  can_call BOOLEAN NOT NULL DEFAULT FALSE,
  as_tech BOOLEAN NOT NULL DEFAULT FALSE,
  muted BOOLEAN NOT NULL DEFAULT FALSE,
  origin_hash TEXT,
  draft JSONB
);

CREATE UNIQUE INDEX IF NOT EXISTS browser_ids
  ON sandboxes (target)
  WHERE target LIKE 'client:%';

CREATE INDEX IF NOT EXISTS expiry ON sandboxes (expires);

CREATE TABLE IF NOT EXISTS tickets (
  id TEXT PRIMARY KEY,
  scope TEXT NOT NULL REFERENCES sandboxes (id) ON DELETE CASCADE,
  ref INTEGER NOT NULL,
  snapshot JSONB NOT NULL,
  UNIQUE (scope, ref)
);

CREATE TABLE IF NOT EXISTS events (
  id BIGSERIAL PRIMARY KEY,
  scope TEXT NOT NULL REFERENCES sandboxes (id) ON DELETE CASCADE,
  ticket TEXT NOT NULL REFERENCES tickets (id) ON DELETE CASCADE,
  at BIGINT NOT NULL,
  kind TEXT NOT NULL,
  text TEXT NOT NULL,
  source TEXT NOT NULL,
  detail JSONB
);

CREATE INDEX IF NOT EXISTS feed ON events (scope, id);

CREATE OR REPLACE FUNCTION nightjar_events_no_update()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'Events are append only';
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION nightjar_events_no_delete()
RETURNS TRIGGER AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM sandboxes WHERE id = OLD.scope) THEN
    RAISE EXCEPTION 'Purge the sandbox to erase events';
  END IF;
  RETURN OLD;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS no_rewrite ON events;
CREATE TRIGGER no_rewrite
  BEFORE UPDATE ON events
  FOR EACH ROW EXECUTE FUNCTION nightjar_events_no_update();

DROP TRIGGER IF EXISTS no_remove ON events;
CREATE TRIGGER no_remove
  BEFORE DELETE ON events
  FOR EACH ROW EXECUTE FUNCTION nightjar_events_no_delete();

CREATE TABLE IF NOT EXISTS jobs (
  id BIGSERIAL PRIMARY KEY,
  scope TEXT NOT NULL REFERENCES sandboxes (id) ON DELETE CASCADE,
  ticket TEXT NOT NULL REFERENCES tickets (id) ON DELETE CASCADE,
  due BIGINT NOT NULL,
  action TEXT NOT NULL,
  token TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  UNIQUE (ticket, action, token)
);

CREATE INDEX IF NOT EXISTS timers ON jobs (due);

CREATE TABLE IF NOT EXISTS calls (
  sid TEXT PRIMARY KEY,
  scope TEXT NOT NULL REFERENCES sandboxes (id) ON DELETE CASCADE,
  ticket TEXT REFERENCES tickets (id) ON DELETE CASCADE,
  leg TEXT NOT NULL,
  token TEXT NOT NULL,
  provider TEXT NOT NULL,
  started BIGINT NOT NULL,
  ended BIGINT,
  status TEXT NOT NULL,
  sequence INTEGER NOT NULL DEFAULT -1,
  data JSONB,
  duration INTEGER,
  price DOUBLE PRECISION,
  currency TEXT,
  link TEXT UNIQUE
);

CREATE INDEX IF NOT EXISTS active_calls ON calls (scope, ended);

CREATE TABLE IF NOT EXISTS phone_links (
  scope TEXT PRIMARY KEY REFERENCES sandboxes (id) ON DELETE CASCADE,
  secret TEXT UNIQUE,
  expires BIGINT NOT NULL,
  sid TEXT UNIQUE REFERENCES calls (sid) ON UPDATE CASCADE ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS caller_roles (
  sid TEXT PRIMARY KEY REFERENCES calls (sid) ON UPDATE CASCADE ON DELETE CASCADE,
  peer TEXT,
  role TEXT NOT NULL,
  next_role TEXT
);

CREATE TABLE IF NOT EXISTS voice_metrics (
  sid TEXT PRIMARY KEY REFERENCES calls (sid) ON UPDATE CASCADE ON DELETE CASCADE,
  first_audio_ms INTEGER,
  fallback TEXT,
  turns INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS receipts (
  scope TEXT NOT NULL REFERENCES sandboxes (id) ON DELETE CASCADE,
  key TEXT NOT NULL,
  response JSONB NOT NULL,
  PRIMARY KEY (scope, key)
);

CREATE TABLE IF NOT EXISTS quotas (
  bucket TEXT PRIMARY KEY,
  used INTEGER NOT NULL,
  expires BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
