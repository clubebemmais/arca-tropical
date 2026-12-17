-- Credito para o negocio (emprestimo / capital de giro): pedidos de proposta das lojas,
-- encaminhados pelo administrador a uma instituicao financeira parceira.
CREATE TABLE IF NOT EXISTS credit_requests (
  id              BIGSERIAL PRIMARY KEY,
  company_id      BIGINT NOT NULL REFERENCES companies(id),
  requested_by    BIGINT REFERENCES users(id),
  amount          NUMERIC(14,2) NOT NULL CHECK (amount > 0),
  term_months     INT NOT NULL CHECK (term_months BETWEEN 1 AND 120),
  purpose         TEXT NOT NULL CHECK (purpose IN ('capital_giro','estoque','equipamentos','reforma','dividas','outro')),
  notes           TEXT,
  contact_name    TEXT NOT NULL,
  contact_phone   TEXT NOT NULL,
  contact_email   TEXT,
  snapshot        JSONB NOT NULL DEFAULT '{}'::jsonb,
  consent_at      TIMESTAMPTZ NOT NULL,
  consent_ip      TEXT,
  status          TEXT NOT NULL DEFAULT 'received' CHECK (status IN ('received','analyzing','sent_partner','offer','accepted','declined','contracted','rejected','cancelled')),
  partner_name    TEXT,
  offer           JSONB,
  admin_notes     TEXT,
  history         JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS credit_requests_company_idx ON credit_requests(company_id, id DESC);
CREATE INDEX IF NOT EXISTS credit_requests_status_idx ON credit_requests(status, updated_at DESC);

INSERT INTO system_settings (key, value) VALUES ('credit', '{"enabled":true,"partner_name":"","partner_info":"","min_amount":1000,"max_amount":200000,"terms":[6,12,18,24,36,48]}')
ON CONFLICT (key) DO NOTHING;
