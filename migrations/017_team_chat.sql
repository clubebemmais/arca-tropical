-- Chat interno da equipe: equipe ARCA (administradores) e equipe de cada loja (dono e funcionarios).
CREATE TABLE IF NOT EXISTS chat_channels (
  id          BIGSERIAL PRIMARY KEY,
  scope       TEXT NOT NULL CHECK (scope IN ('admin','company')),
  company_id  BIGINT REFERENCES companies(id),
  kind        TEXT NOT NULL DEFAULT 'channel' CHECK (kind IN ('channel','direct')),
  name        TEXT,
  topic       TEXT,
  direct_key  TEXT,
  is_default  BOOLEAN NOT NULL DEFAULT false,
  created_by  BIGINT REFERENCES users(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  archived_at TIMESTAMPTZ,
  CHECK ((scope = 'admin' AND company_id IS NULL) OR (scope = 'company' AND company_id IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS chat_channels_direct_uq ON chat_channels(scope, COALESCE(company_id, 0), direct_key) WHERE direct_key IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS chat_channels_default_uq ON chat_channels(scope, COALESCE(company_id, 0)) WHERE is_default;

CREATE TABLE IF NOT EXISTS chat_messages (
  id          BIGSERIAL PRIMARY KEY,
  channel_id  BIGINT NOT NULL REFERENCES chat_channels(id),
  user_id     BIGINT NOT NULL REFERENCES users(id),
  body        TEXT NOT NULL,
  reply_to    BIGINT REFERENCES chat_messages(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  edited_at   TIMESTAMPTZ,
  deleted_at  TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS chat_messages_channel_idx ON chat_messages(channel_id, id);

CREATE TABLE IF NOT EXISTS chat_reads (
  channel_id  BIGINT NOT NULL REFERENCES chat_channels(id),
  user_id     BIGINT NOT NULL REFERENCES users(id),
  last_read_id BIGINT NOT NULL DEFAULT 0,
  muted       BOOLEAN NOT NULL DEFAULT false,
  PRIMARY KEY (channel_id, user_id)
);
