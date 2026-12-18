-- Contas a pagar e receber mais completas, importacao de NF-e, cadastro de revendedor com senha,
-- documentos do pedido de credito, antecipacao de parcelas, sugestoes e treinamentos.

-- ---------- Contas a pagar / receber ----------
ALTER TABLE accounts_payable ADD COLUMN IF NOT EXISTS category TEXT;
ALTER TABLE accounts_payable ADD COLUMN IF NOT EXISTS payment_method TEXT;
ALTER TABLE accounts_payable ADD COLUMN IF NOT EXISTS paid_amount NUMERIC(14,2);
ALTER TABLE accounts_payable ADD COLUMN IF NOT EXISTS notes TEXT;
ALTER TABLE accounts_payable ADD COLUMN IF NOT EXISTS doc_number TEXT;
ALTER TABLE accounts_payable ADD COLUMN IF NOT EXISTS group_id TEXT;
ALTER TABLE accounts_payable ADD COLUMN IF NOT EXISTS installment_no INT;
ALTER TABLE accounts_payable ADD COLUMN IF NOT EXISTS installment_count INT;
ALTER TABLE accounts_payable ADD COLUMN IF NOT EXISTS cancelled_at TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS accounts_payable_company_due ON accounts_payable(company_id, status, due_date);

ALTER TABLE accounts_receivable ADD COLUMN IF NOT EXISTS category TEXT;
ALTER TABLE accounts_receivable ADD COLUMN IF NOT EXISTS payment_method TEXT;
ALTER TABLE accounts_receivable ADD COLUMN IF NOT EXISTS paid_amount NUMERIC(14,2);
ALTER TABLE accounts_receivable ADD COLUMN IF NOT EXISTS notes TEXT;
ALTER TABLE accounts_receivable ADD COLUMN IF NOT EXISTS doc_number TEXT;
ALTER TABLE accounts_receivable ADD COLUMN IF NOT EXISTS group_id TEXT;
ALTER TABLE accounts_receivable ADD COLUMN IF NOT EXISTS installment_no INT;
ALTER TABLE accounts_receivable ADD COLUMN IF NOT EXISTS installment_count INT;
ALTER TABLE accounts_receivable ADD COLUMN IF NOT EXISTS cancelled_at TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS accounts_receivable_company_due ON accounts_receivable(company_id, status, due_date);

-- ---------- NF-e importada (evita importar a mesma nota duas vezes) ----------
ALTER TABLE purchases ADD COLUMN IF NOT EXISTS nfe_key TEXT;
ALTER TABLE purchases ADD COLUMN IF NOT EXISTS nfe_number TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS purchases_nfe_key_unique ON purchases(company_id, nfe_key) WHERE nfe_key IS NOT NULL AND status <> 'cancelled';
ALTER TABLE products ADD COLUMN IF NOT EXISTS supplier_codes JSONB NOT NULL DEFAULT '{}';

-- ---------- Revendedor: o candidato cria a propria senha; a candidatura pode ser recusada ----------
ALTER TABLE resellers ADD COLUMN IF NOT EXISTS pending_password_hash TEXT;
ALTER TABLE resellers ADD COLUMN IF NOT EXISTS rejected_reason TEXT;
ALTER TABLE resellers ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMPTZ;

-- ---------- Credito para o negocio: dados de analise, documentos e foto do rosto ----------
ALTER TABLE credit_requests ADD COLUMN IF NOT EXISTS analysis JSONB NOT NULL DEFAULT '{}';
CREATE TABLE IF NOT EXISTS credit_documents (
  id          BIGSERIAL PRIMARY KEY,
  request_id  BIGINT NOT NULL REFERENCES credit_requests(id),
  company_id  BIGINT NOT NULL REFERENCES companies(id),
  kind        TEXT NOT NULL CHECK (kind IN ('cpf','rg','cnh','address','selfie','cnpj_card','income','other')),
  file_name   TEXT NOT NULL,
  mime        TEXT NOT NULL,
  size        INT NOT NULL,
  sha256      TEXT NOT NULL,
  data        BYTEA NOT NULL,
  uploaded_by BIGINT REFERENCES users(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS credit_documents_request_idx ON credit_documents(request_id);
ALTER TABLE credit_installments ADD COLUMN IF NOT EXISTS anticipated BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE credit_installments ADD COLUMN IF NOT EXISTS original_due_date DATE;

-- ---------- Faturas: parcelamento com juros ao mes ----------
UPDATE system_settings SET value = jsonb_build_object('split_enabled', true, 'split_max', 6, 'split_fee_pct', 0, 'split_min_part', 50, 'split_interest_month', 2)
 WHERE key='invoice' AND NOT (value ? 'split_interest_month');
INSERT INTO system_settings (key, value) VALUES ('invoice', '{"split_enabled":true,"split_max":6,"split_fee_pct":0,"split_min_part":50,"split_interest_month":2}') ON CONFLICT (key) DO NOTHING;
ALTER TABLE invoice_items DROP CONSTRAINT IF EXISTS invoice_items_kind_check;
ALTER TABLE invoice_items ADD CONSTRAINT invoice_items_kind_check CHECK (kind IN ('plan','setup','loan','split_fee','split_part','split_interest','adjust'));
ALTER TABLE subscription_payments ADD COLUMN IF NOT EXISTS pix_qr TEXT;
ALTER TABLE subscription_payments ADD COLUMN IF NOT EXISTS pix_qr_base64 TEXT;
ALTER TABLE subscription_payments ADD COLUMN IF NOT EXISTS pix_expires_at TIMESTAMPTZ;

-- ---------- Sugestoes de melhoria ----------
CREATE TABLE IF NOT EXISTS suggestions (
  id          BIGSERIAL PRIMARY KEY,
  company_id  BIGINT REFERENCES companies(id),
  user_id     BIGINT REFERENCES users(id),
  title       TEXT NOT NULL,
  body        TEXT NOT NULL,
  area        TEXT NOT NULL DEFAULT 'geral',
  status      TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','review','planned','doing','done','declined')),
  admin_reply TEXT,
  votes       INT NOT NULL DEFAULT 0,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS suggestion_votes (
  suggestion_id BIGINT NOT NULL REFERENCES suggestions(id),
  company_id    BIGINT NOT NULL REFERENCES companies(id),
  user_id       BIGINT NOT NULL REFERENCES users(id),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (suggestion_id, user_id)
);

-- ---------- Treinamentos: progresso de cada usuario ----------
CREATE TABLE IF NOT EXISTS training_progress (
  user_id     BIGINT NOT NULL REFERENCES users(id),
  company_id  BIGINT REFERENCES companies(id),
  lesson      TEXT NOT NULL,
  done_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, lesson)
);
