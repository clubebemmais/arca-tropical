-- Site (demonstracao, leads, revendedores) e area administrativa (suporte, comunicados, cobranca, modo suporte).

-- Lojas de demonstracao: sem assinatura, apagadas automaticamente
ALTER TABLE companies ADD COLUMN IF NOT EXISTS is_demo BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE companies ADD COLUMN IF NOT EXISTS demo_expires_at TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS companies_demo_idx ON companies(demo_expires_at) WHERE is_demo;

-- Revendedores: candidaturas pelo site aguardam aprovacao
ALTER TABLE resellers DROP CONSTRAINT IF EXISTS resellers_status_check;
ALTER TABLE resellers ADD CONSTRAINT resellers_status_check CHECK (status IN ('pending','active','suspended','cancelled','rejected'));
ALTER TABLE resellers ADD COLUMN IF NOT EXISTS city TEXT;
ALTER TABLE resellers ADD COLUMN IF NOT EXISTS application_notes TEXT;

-- Oportunidades de venda (leads) vindas do site
CREATE TABLE IF NOT EXISTS leads (
  id          BIGSERIAL PRIMARY KEY,
  name        TEXT NOT NULL,
  email       TEXT,
  phone       TEXT,
  company     TEXT,
  segment     TEXT,
  source      TEXT NOT NULL CHECK (source IN ('contact','whatsapp','reseller','segment','demo')),
  message     TEXT,
  page        TEXT,
  status      TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','contacted','negotiating','won','lost')),
  notes       TEXT,
  company_id  BIGINT REFERENCES companies(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS leads_status_idx ON leads(status, id DESC);

-- Modo suporte: sessao somente leitura aberta pelo administrador
ALTER TABLE user_sessions ADD COLUMN IF NOT EXISTS impersonator_id BIGINT REFERENCES users(id);
ALTER TABLE user_sessions ADD COLUMN IF NOT EXISTS read_only BOOLEAN NOT NULL DEFAULT false;

-- Central de suporte (chamados)
CREATE TABLE IF NOT EXISTS support_tickets (
  id          BIGSERIAL PRIMARY KEY,
  company_id  BIGINT NOT NULL REFERENCES companies(id),
  opened_by   BIGINT REFERENCES users(id),
  subject     TEXT NOT NULL,
  category    TEXT NOT NULL DEFAULT 'duvida' CHECK (category IN ('duvida','problema','financeiro','sugestao','outro')),
  priority    TEXT NOT NULL DEFAULT 'normal' CHECK (priority IN ('baixa','normal','alta','urgente')),
  status      TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','answered','waiting','closed')),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  closed_at   TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS support_tickets_company_idx ON support_tickets(company_id, id DESC);
CREATE INDEX IF NOT EXISTS support_tickets_status_idx ON support_tickets(status, updated_at DESC);
CREATE TABLE IF NOT EXISTS support_messages (
  id          BIGSERIAL PRIMARY KEY,
  ticket_id   BIGINT NOT NULL REFERENCES support_tickets(id),
  company_id  BIGINT NOT NULL REFERENCES companies(id),
  author_id   BIGINT REFERENCES users(id),
  from_admin  BOOLEAN NOT NULL DEFAULT false,
  body        TEXT NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS support_messages_ticket_idx ON support_messages(ticket_id, id);

-- Comunicados para as lojas
CREATE TABLE IF NOT EXISTS announcements (
  id          BIGSERIAL PRIMARY KEY,
  title       TEXT NOT NULL,
  body        TEXT NOT NULL,
  level       TEXT NOT NULL DEFAULT 'info' CHECK (level IN ('info','success','warning')),
  plan_ids    BIGINT[] NOT NULL DEFAULT '{}',
  starts_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  ends_at     TIMESTAMPTZ,
  active      BOOLEAN NOT NULL DEFAULT true,
  link_url    TEXT,
  created_by  BIGINT REFERENCES users(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Lembretes de cobranca enviados (um por etapa por cobranca)
CREATE TABLE IF NOT EXISTS dunning_log (
  payment_id  BIGINT NOT NULL REFERENCES subscription_payments(id),
  company_id  BIGINT NOT NULL REFERENCES companies(id),
  stage       TEXT NOT NULL,
  channel     TEXT NOT NULL DEFAULT 'email',
  delivered   BOOLEAN NOT NULL DEFAULT false,
  sent_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (payment_id, stage, channel)
);

-- Canal de vendas exibido no site
INSERT INTO system_settings (key, value) VALUES ('site', '{"sales_whatsapp":"","sales_email":"","demo_hours":24}')
ON CONFLICT (key) DO NOTHING;
