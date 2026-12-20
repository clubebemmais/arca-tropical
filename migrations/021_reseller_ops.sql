-- Revendedor: prospects (CRM), campanhas com premios, agenda de implantacao, nota fiscal no saque

CREATE TABLE IF NOT EXISTS reseller_prospects (
  id             BIGSERIAL PRIMARY KEY,
  reseller_id    BIGINT NOT NULL REFERENCES resellers(id),
  name           TEXT NOT NULL,
  contact_name   TEXT,
  phone          TEXT,
  email          TEXT,
  city           TEXT,
  segment        TEXT,
  stage          TEXT NOT NULL DEFAULT 'lead' CHECK (stage IN ('lead', 'contacted', 'demo', 'proposal', 'won', 'lost')),
  next_action    TEXT,
  next_action_at TIMESTAMPTZ,
  reminded_at    TIMESTAMPTZ,
  notes          TEXT,
  lost_reason    TEXT,
  company_id     BIGINT REFERENCES companies(id),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS reseller_prospects_idx ON reseller_prospects(reseller_id, stage);

CREATE TABLE IF NOT EXISTS reseller_prospect_events (
  id          BIGSERIAL PRIMARY KEY,
  prospect_id BIGINT NOT NULL REFERENCES reseller_prospects(id) ON DELETE CASCADE,
  stage       TEXT,
  note        TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS reseller_campaigns (
  id          BIGSERIAL PRIMARY KEY,
  title       TEXT NOT NULL,
  description TEXT,
  metric      TEXT NOT NULL CHECK (metric IN ('new_paying', 'new_signups', 'revenue')),
  starts_on   DATE NOT NULL,
  ends_on     DATE NOT NULL,
  prizes      JSONB NOT NULL DEFAULT '[]',
  min_target  NUMERIC(14,2) NOT NULL DEFAULT 0,
  audience    TEXT NOT NULL DEFAULT 'all' CHECK (audience IN ('all', 'reseller', 'accountant')),
  active      BOOLEAN NOT NULL DEFAULT true,
  winners     JSONB,
  created_by  BIGINT REFERENCES users(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (ends_on >= starts_on)
);

CREATE TABLE IF NOT EXISTS reseller_appointments (
  id           BIGSERIAL PRIMARY KEY,
  reseller_id  BIGINT NOT NULL REFERENCES resellers(id),
  company_id   BIGINT REFERENCES companies(id),
  prospect_id  BIGINT REFERENCES reseller_prospects(id) ON DELETE SET NULL,
  kind         TEXT NOT NULL DEFAULT 'implantacao' CHECK (kind IN ('implantacao', 'treinamento', 'visita', 'demonstracao', 'suporte')),
  title        TEXT NOT NULL,
  starts_at    TIMESTAMPTZ NOT NULL,
  duration_min INT NOT NULL DEFAULT 60,
  place        TEXT,
  status       TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'done', 'cancelled')),
  notes        TEXT,
  reminded_at  TIMESTAMPTZ,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS reseller_appointments_idx ON reseller_appointments(reseller_id, starts_at);

ALTER TABLE withdrawals ADD COLUMN IF NOT EXISTS invoice_name TEXT;
ALTER TABLE withdrawals ADD COLUMN IF NOT EXISTS invoice_mime TEXT;
ALTER TABLE withdrawals ADD COLUMN IF NOT EXISTS invoice_data BYTEA;
ALTER TABLE withdrawals ADD COLUMN IF NOT EXISTS invoice_number TEXT;
ALTER TABLE withdrawals ADD COLUMN IF NOT EXISTS invoice_at TIMESTAMPTZ;

-- avisos de cobranca atrasada para o parceiro (um por fatura)
ALTER TABLE subscription_payments ADD COLUMN IF NOT EXISTS reseller_late_notified BOOLEAN NOT NULL DEFAULT false;
