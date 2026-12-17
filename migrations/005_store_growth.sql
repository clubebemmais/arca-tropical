-- Melhorias do painel da loja: configuracoes, cashback/vale-troca, taxas, orcamentos, Pix no PDV, avisos e fiscal.

-- Configuracoes da loja (cupom, cashback, taxas, metas, avisos, fiscal, primeiros passos)
ALTER TABLE companies ADD COLUMN IF NOT EXISTS settings JSONB NOT NULL DEFAULT '{}'::jsonb;
-- Access Token do Mercado Pago da PROPRIA loja (Pix no PDV), cifrado com APP_ENCRYPTION_KEY
ALTER TABLE companies ADD COLUMN IF NOT EXISTS mp_access_token_enc TEXT;

-- Clientes: aniversario e saldo (cashback + vale-troca)
ALTER TABLE customers ADD COLUMN IF NOT EXISTS birthdate DATE;
ALTER TABLE customers ADD COLUMN IF NOT EXISTS balance NUMERIC(14,2) NOT NULL DEFAULT 0;
ALTER TABLE customers ADD CONSTRAINT customers_balance_nonneg CHECK (balance >= 0);

CREATE TABLE IF NOT EXISTS customer_balance_moves (
  id          BIGSERIAL PRIMARY KEY,
  company_id  BIGINT NOT NULL REFERENCES companies(id),
  customer_id BIGINT NOT NULL REFERENCES customers(id),
  sale_id     BIGINT REFERENCES sales(id),
  kind        TEXT NOT NULL CHECK (kind IN ('cashback','cashback_reversal','voucher','use','use_reversal','adjust')),
  amount      NUMERIC(14,2) NOT NULL,
  balance_after NUMERIC(14,2) NOT NULL,
  notes       TEXT,
  user_id     BIGINT REFERENCES users(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS customer_balance_moves_customer_idx ON customer_balance_moves(customer_id, id);

-- Pagamento com saldo do cliente e taxas das maquininhas
ALTER TABLE payments DROP CONSTRAINT IF EXISTS payments_method_check;
ALTER TABLE payments ADD CONSTRAINT payments_method_check CHECK (method IN ('cash','pix','debit','credit','transfer','store_credit','balance'));
ALTER TABLE payments ADD COLUMN IF NOT EXISTS fee NUMERIC(14,2) NOT NULL DEFAULT 0;
ALTER TABLE payments ADD COLUMN IF NOT EXISTS pix_charge_id BIGINT;

ALTER TABLE sales ADD COLUMN IF NOT EXISTS fee_total NUMERIC(14,2) NOT NULL DEFAULT 0;
ALTER TABLE sales ADD COLUMN IF NOT EXISTS cashback NUMERIC(14,2) NOT NULL DEFAULT 0;
ALTER TABLE sales ADD COLUMN IF NOT EXISTS quote_id BIGINT;

-- Orcamentos / pre-venda
CREATE TABLE IF NOT EXISTS quotes (
  id            BIGSERIAL PRIMARY KEY,
  company_id    BIGINT NOT NULL REFERENCES companies(id),
  customer_id   BIGINT REFERENCES customers(id),
  customer_name TEXT,
  customer_phone TEXT,
  items         JSONB NOT NULL,
  subtotal      NUMERIC(14,2) NOT NULL,
  discount      NUMERIC(14,2) NOT NULL DEFAULT 0,
  total         NUMERIC(14,2) NOT NULL,
  notes         TEXT,
  valid_until   DATE NOT NULL,
  status        TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','converted','cancelled')),
  sale_id       BIGINT REFERENCES sales(id),
  created_by    BIGINT REFERENCES users(id),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS quotes_company_idx ON quotes(company_id, id DESC);

-- Cobrancas Pix geradas no PDV (Mercado Pago da loja)
CREATE TABLE IF NOT EXISTS pix_charges (
  id            BIGSERIAL PRIMARY KEY,
  company_id    BIGINT NOT NULL REFERENCES companies(id),
  client_uuid   UUID NOT NULL,
  amount        NUMERIC(14,2) NOT NULL CHECK (amount > 0),
  mp_payment_id TEXT,
  status        TEXT NOT NULL DEFAULT 'pending',
  qr_code       TEXT,
  qr_base64     TEXT,
  expires_at    TIMESTAMPTZ,
  sale_id       BIGINT REFERENCES sales(id),
  created_by    BIGINT REFERENCES users(id),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  approved_at   TIMESTAMPTZ,
  UNIQUE (company_id, client_uuid)
);

-- Controle de avisos automaticos por e-mail (um por tipo por dia)
CREATE TABLE IF NOT EXISTS store_alert_log (
  company_id BIGINT NOT NULL REFERENCES companies(id),
  kind       TEXT NOT NULL,
  sent_on    DATE NOT NULL,
  PRIMARY KEY (company_id, kind, sent_on)
);

-- Fiscal: CFOP padrao por produto
ALTER TABLE products ADD COLUMN IF NOT EXISTS cfop TEXT;

-- Emissor de nota fiscal na loja de aplicativos (ativacao sob solicitacao)
INSERT INTO integration_apps (slug, name, category, tags, third_party_support, description, sort)
VALUES ('emissor-nfce', 'Emissor de NFC-e / NF-e', 'financeiro', ARRAY['Nota Fiscal'], true,
        'Emissão de nota fiscal de consumidor (NFC-e) e NF-e direto do PDV, por meio de um emissor homologado. Exige certificado digital A1 e CSC da SEFAZ.', 5)
ON CONFLICT (slug) DO NOTHING;
