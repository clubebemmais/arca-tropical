-- Area das lojas: catalogo online com pedidos pelo WhatsApp, notas fiscais (NFC-e) por emissor contratado.

ALTER TABLE companies ADD COLUMN IF NOT EXISTS catalog_slug TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS companies_catalog_slug_uq ON companies(lower(catalog_slug)) WHERE catalog_slug IS NOT NULL;
ALTER TABLE products ADD COLUMN IF NOT EXISTS catalog_hidden BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE products ADD COLUMN IF NOT EXISTS catalog_featured BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS catalog_orders (
  id             BIGSERIAL PRIMARY KEY,
  company_id     BIGINT NOT NULL REFERENCES companies(id),
  code           TEXT NOT NULL,
  customer_name  TEXT NOT NULL,
  customer_phone TEXT NOT NULL,
  items          JSONB NOT NULL,
  subtotal       NUMERIC(14,2) NOT NULL,
  delivery_fee   NUMERIC(14,2) NOT NULL DEFAULT 0,
  total          NUMERIC(14,2) NOT NULL,
  delivery       TEXT NOT NULL DEFAULT 'retirada' CHECK (delivery IN ('retirada','entrega')),
  address        TEXT,
  payment        TEXT,
  notes          TEXT,
  status         TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','confirmed','done','cancelled')),
  quote_id       BIGINT REFERENCES quotes(id),
  ip             TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (company_id, code)
);
CREATE INDEX IF NOT EXISTS catalog_orders_company_idx ON catalog_orders(company_id, id DESC);
CREATE INDEX IF NOT EXISTS catalog_orders_ip_idx ON catalog_orders(ip, created_at);

-- Notas fiscais de consumidor (NFC-e) emitidas por um emissor contratado (ex.: Focus NFe)
CREATE TABLE IF NOT EXISTS fiscal_documents (
  id           BIGSERIAL PRIMARY KEY,
  company_id   BIGINT NOT NULL REFERENCES companies(id),
  sale_id      BIGINT NOT NULL REFERENCES sales(id),
  model        TEXT NOT NULL DEFAULT 'nfce',
  provider     TEXT NOT NULL,
  environment  TEXT NOT NULL,
  ref          TEXT NOT NULL UNIQUE,
  status       TEXT NOT NULL DEFAULT 'processing' CHECK (status IN ('processing','authorized','rejected','cancelled','error')),
  access_key   TEXT,
  number       TEXT,
  series       TEXT,
  danfe_url    TEXT,
  xml_url      TEXT,
  message      TEXT,
  created_by   BIGINT REFERENCES users(id),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS fiscal_documents_sale_idx ON fiscal_documents(company_id, sale_id);
ALTER TABLE companies ADD COLUMN IF NOT EXISTS fiscal_token_enc TEXT;

-- Fidelidade: troca de pontos por saldo
ALTER TABLE customer_balance_moves DROP CONSTRAINT IF EXISTS customer_balance_moves_kind_check;
ALTER TABLE customer_balance_moves ADD CONSTRAINT customer_balance_moves_kind_check CHECK (kind IN ('cashback','cashback_reversal','voucher','use','use_reversal','adjust','loyalty'));
