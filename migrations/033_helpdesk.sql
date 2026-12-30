-- Atendimento ao cliente da loja: robo de respostas automaticas e transferencia para atendente
ALTER TABLE companies ADD COLUMN IF NOT EXISTS help_slug TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS companies_help_slug_idx ON companies(lower(help_slug)) WHERE help_slug IS NOT NULL;
CREATE TABLE IF NOT EXISTS helpdesk_chats (
  id               BIGSERIAL PRIMARY KEY,
  company_id       BIGINT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  token            TEXT NOT NULL UNIQUE,
  name             TEXT NOT NULL,
  phone            TEXT NOT NULL,
  status           TEXT NOT NULL DEFAULT 'bot' CHECK (status IN ('bot', 'waiting', 'open', 'closed')),
  misses           INT NOT NULL DEFAULT 0,
  resolved_by_bot  BOOLEAN NOT NULL DEFAULT false,
  assigned_to      BIGINT REFERENCES users(id) ON DELETE SET NULL,
  ip_hash          TEXT,
  last_msg_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  staff_seen_at    TIMESTAMPTZ,
  notified_at      TIMESTAMPTZ,
  handoff_at       TIMESTAMPTZ,
  closed_at        TIMESTAMPTZ,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS helpdesk_chats_co_idx ON helpdesk_chats(company_id, status, last_msg_at DESC);
CREATE TABLE IF NOT EXISTS helpdesk_messages (
  id          BIGSERIAL PRIMARY KEY,
  chat_id     BIGINT NOT NULL REFERENCES helpdesk_chats(id) ON DELETE CASCADE,
  company_id  BIGINT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  sender      TEXT NOT NULL CHECK (sender IN ('customer', 'bot', 'staff')),
  author_id   BIGINT REFERENCES users(id) ON DELETE SET NULL,
  body        TEXT NOT NULL,
  options     JSONB,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS helpdesk_messages_idx ON helpdesk_messages(chat_id, id);
