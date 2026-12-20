-- Site: chat de vendas ao vivo, agenda de demonstracoes

CREATE TABLE IF NOT EXISTS site_chats (
  id              BIGSERIAL PRIMARY KEY,
  token           TEXT NOT NULL UNIQUE,
  name            TEXT NOT NULL,
  contact         TEXT,
  page            TEXT,
  status          TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  assigned_to     BIGINT REFERENCES users(id),
  lead_id         BIGINT REFERENCES leads(id),
  ip_hash         TEXT,
  last_msg_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  admin_seen_at   TIMESTAMPTZ,
  visitor_seen_at TIMESTAMPTZ,
  notified_at     TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS site_chats_status_idx ON site_chats(status, last_msg_at DESC);

CREATE TABLE IF NOT EXISTS site_chat_messages (
  id         BIGSERIAL PRIMARY KEY,
  chat_id    BIGINT NOT NULL REFERENCES site_chats(id) ON DELETE CASCADE,
  from_admin BOOLEAN NOT NULL DEFAULT false,
  author_id  BIGINT REFERENCES users(id),
  body       TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS site_chat_messages_idx ON site_chat_messages(chat_id, id);

CREATE TABLE IF NOT EXISTS demo_bookings (
  id           BIGSERIAL PRIMARY KEY,
  starts_at    TIMESTAMPTZ NOT NULL,
  minutes      INT NOT NULL DEFAULT 30,
  name         TEXT NOT NULL,
  phone        TEXT NOT NULL,
  email        TEXT,
  company      TEXT,
  segment      TEXT,
  notes        TEXT,
  status       TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'done', 'cancelled', 'no_show')),
  meeting_link TEXT,
  lead_id      BIGINT REFERENCES leads(id),
  reminded_at  TIMESTAMPTZ,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS demo_bookings_slot_uq ON demo_bookings(starts_at) WHERE status = 'scheduled';

ALTER TABLE leads DROP CONSTRAINT IF EXISTS leads_source_check;
ALTER TABLE leads ADD CONSTRAINT leads_source_check CHECK (source IN ('contact', 'whatsapp', 'reseller', 'segment', 'demo', 'chat', 'agenda'));

INSERT INTO system_settings (key, value) VALUES
  ('demo_slots', '{"enabled": true, "days": [1, 2, 3, 4, 5], "start": "09:00", "end": "18:00", "minutes": 30, "advance_days": 14, "min_notice_hours": 2, "meeting_link": ""}'),
  ('site_chat', '{"enabled": true, "greeting": "Olá! Tire suas dúvidas sobre o sistema com a nossa equipe.", "offline_text": "Estamos fora do horário agora. Deixe sua mensagem e o seu WhatsApp que respondemos assim que possível.", "hours": {"days": [1, 2, 3, 4, 5, 6], "start": "08:00", "end": "18:00"}}')
ON CONFLICT (key) DO NOTHING;
