-- Area administrativa: tarefas da equipe, aparelhos conhecidos (alerta de novo acesso), NFS-e das mensalidades do sistema

CREATE TABLE IF NOT EXISTS admin_tasks (
  id          BIGSERIAL PRIMARY KEY,
  title       TEXT NOT NULL,
  notes       TEXT,
  due_at      TIMESTAMPTZ,
  assigned_to BIGINT REFERENCES users(id),
  company_id  BIGINT REFERENCES companies(id),
  status      TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'done')),
  done_at     TIMESTAMPTZ,
  done_by     BIGINT REFERENCES users(id),
  reminded_at TIMESTAMPTZ,
  created_by  BIGINT REFERENCES users(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS admin_tasks_open_idx ON admin_tasks(status, due_at);

CREATE TABLE IF NOT EXISTS user_known_devices (
  user_id     BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  fingerprint TEXT NOT NULL,
  label       TEXT,
  ip          TEXT,
  first_seen  TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen   TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, fingerprint)
);

CREATE TABLE IF NOT EXISTS platform_invoices (
  id                      BIGSERIAL PRIMARY KEY,
  subscription_payment_id BIGINT NOT NULL UNIQUE REFERENCES subscription_payments(id),
  company_id              BIGINT NOT NULL REFERENCES companies(id),
  ref                     TEXT NOT NULL UNIQUE,
  amount                  NUMERIC(14,2) NOT NULL,
  environment             TEXT NOT NULL,
  status                  TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processing', 'authorized', 'error', 'cancelled')),
  number                  TEXT,
  verification_code       TEXT,
  pdf_url                 TEXT,
  xml_url                 TEXT,
  error                   TEXT,
  attempts                INT NOT NULL DEFAULT 0,
  created_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at              TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS platform_invoices_status_idx ON platform_invoices(status);

ALTER TABLE companies ADD COLUMN IF NOT EXISTS ibge_code TEXT;

INSERT INTO system_settings (key, value) VALUES
  ('security', '{"require_2fa": {"owner": false, "manager": false, "finance": false, "reseller": false, "accountant": false, "staff": false}, "new_device_alert": true}'),
  ('nfse', '{"enabled": false, "environment": "homologacao", "cnpj": "", "inscricao_municipal": "", "codigo_municipio": "", "item_lista_servico": "", "codigo_tributario_municipio": "", "aliquota": 0, "discriminacao": "Licença de uso do sistema ARCA TROPICAL SISTEMAS PRO – {plano} – referência {referencia}"}')
ON CONFLICT (key) DO NOTHING;
