-- Balanco de estoque pelo celular, entregas (entregadores e status), mensalidade no cartao recorrente
-- e integracao com Mercado Livre e Shopee.

-- ===== Balanco de estoque =====
CREATE TABLE IF NOT EXISTS stock_counts (
  id          BIGSERIAL PRIMARY KEY,
  company_id  BIGINT NOT NULL REFERENCES companies(id),
  branch_id   BIGINT NOT NULL REFERENCES branches(id),
  name        TEXT NOT NULL,
  status      TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','applied','cancelled')),
  zero_missing BOOLEAN NOT NULL DEFAULT false,
  created_by  BIGINT REFERENCES users(id),
  applied_by  BIGINT REFERENCES users(id),
  applied_at  TIMESTAMPTZ,
  summary     JSONB,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS stock_counts_co_idx ON stock_counts(company_id, id DESC);
CREATE TABLE IF NOT EXISTS stock_count_items (
  id          BIGSERIAL PRIMARY KEY,
  count_id    BIGINT NOT NULL REFERENCES stock_counts(id) ON DELETE CASCADE,
  company_id  BIGINT NOT NULL REFERENCES companies(id),
  product_id  BIGINT NOT NULL REFERENCES products(id),
  counted     NUMERIC(14,3) NOT NULL DEFAULT 0,
  expected    NUMERIC(14,3),
  updated_by  BIGINT REFERENCES users(id),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (count_id, product_id)
);

-- ===== Entregas =====
CREATE TABLE IF NOT EXISTS couriers (
  id          BIGSERIAL PRIMARY KEY,
  company_id  BIGINT NOT NULL REFERENCES companies(id),
  name        TEXT NOT NULL,
  phone       TEXT,
  token       TEXT NOT NULL UNIQUE,
  active      BOOLEAN NOT NULL DEFAULT true,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS couriers_co_idx ON couriers(company_id);
ALTER TABLE catalog_orders ADD COLUMN IF NOT EXISTS zone TEXT;
ALTER TABLE catalog_orders ADD COLUMN IF NOT EXISTS courier_id BIGINT REFERENCES couriers(id);
ALTER TABLE catalog_orders ADD COLUMN IF NOT EXISTS delivery_status TEXT CHECK (delivery_status IN ('waiting','out','delivered'));
ALTER TABLE catalog_orders ADD COLUMN IF NOT EXISTS out_at TIMESTAMPTZ;
ALTER TABLE catalog_orders ADD COLUMN IF NOT EXISTS delivered_at TIMESTAMPTZ;

-- ===== Mensalidade no cartao (assinatura do Mercado Pago) =====
ALTER TABLE customer_plans ADD COLUMN IF NOT EXISTS mp_preapproval_id TEXT;
ALTER TABLE customer_plans ADD COLUMN IF NOT EXISTS card_status TEXT;
ALTER TABLE customer_plans ADD COLUMN IF NOT EXISTS card_link TEXT;
ALTER TABLE customer_plans ADD COLUMN IF NOT EXISTS card_email TEXT;
ALTER TABLE customer_plan_charges ADD COLUMN IF NOT EXISTS mp_auth_payment_id TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS cpc_auth_pay_uq ON customer_plan_charges(mp_auth_payment_id) WHERE mp_auth_payment_id IS NOT NULL;

-- ===== Mercado Livre e Shopee =====
CREATE TABLE IF NOT EXISTS marketplace_accounts (
  id            BIGSERIAL PRIMARY KEY,
  company_id    BIGINT NOT NULL REFERENCES companies(id),
  channel       TEXT NOT NULL CHECK (channel IN ('ml','shopee')),
  seller_id     TEXT NOT NULL,
  name          TEXT,
  access_enc    TEXT NOT NULL,
  refresh_enc   TEXT,
  expires_at    TIMESTAMPTZ,
  sync_stock    BOOLEAN NOT NULL DEFAULT true,
  last_sync_at  TIMESTAMPTZ,
  last_error    TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (company_id, channel),
  UNIQUE (channel, seller_id)
);
CREATE TABLE IF NOT EXISTS marketplace_listings (
  id           BIGSERIAL PRIMARY KEY,
  company_id   BIGINT NOT NULL REFERENCES companies(id),
  channel      TEXT NOT NULL,
  external_id  TEXT NOT NULL,
  model_id     TEXT NOT NULL DEFAULT '',
  title        TEXT,
  sku          TEXT,
  product_id   BIGINT REFERENCES products(id),
  last_qty     NUMERIC(14,3),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (company_id, channel, external_id, model_id)
);
CREATE TABLE IF NOT EXISTS marketplace_orders (
  id           BIGSERIAL PRIMARY KEY,
  company_id   BIGINT NOT NULL REFERENCES companies(id),
  channel      TEXT NOT NULL,
  external_id  TEXT NOT NULL,
  status       TEXT,
  buyer        TEXT,
  total        NUMERIC(14,2) NOT NULL DEFAULT 0,
  items        JSONB NOT NULL DEFAULT '[]',
  stock_done   BOOLEAN NOT NULL DEFAULT false,
  ordered_at   TIMESTAMPTZ,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (channel, external_id)
);
CREATE INDEX IF NOT EXISTS mko_co_idx ON marketplace_orders(company_id, id DESC);
