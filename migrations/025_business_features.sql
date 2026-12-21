-- Funcoes por ramo: veiculos/aparelhos/pets do cliente, checklist e garantia na OS, retornos (revisao),
-- pacotes de servicos, check-in de academia, tela da cozinha, comissao por servico e agendamento online.

CREATE TABLE IF NOT EXISTS customer_assets (
  id          BIGSERIAL PRIMARY KEY,
  company_id  BIGINT NOT NULL REFERENCES companies(id),
  customer_id BIGINT REFERENCES customers(id),
  kind        TEXT NOT NULL CHECK (kind IN ('vehicle', 'device', 'pet')),
  name        TEXT NOT NULL,
  ident       TEXT,
  data        JSONB NOT NULL DEFAULT '{}',
  notes       TEXT,
  active      BOOLEAN NOT NULL DEFAULT true,
  created_by  BIGINT REFERENCES users(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS customer_assets_co_idx ON customer_assets(company_id, kind, active);
CREATE INDEX IF NOT EXISTS customer_assets_ident_idx ON customer_assets(company_id, lower(ident));

ALTER TABLE service_orders ADD COLUMN IF NOT EXISTS asset_id BIGINT REFERENCES customer_assets(id);
ALTER TABLE service_orders ADD COLUMN IF NOT EXISTS km INT;
ALTER TABLE service_orders ADD COLUMN IF NOT EXISTS checklist JSONB NOT NULL DEFAULT '{}';
ALTER TABLE service_orders ADD COLUMN IF NOT EXISTS device_pass_enc TEXT;
ALTER TABLE service_orders ADD COLUMN IF NOT EXISTS warranty_days INT;
ALTER TABLE service_orders ADD COLUMN IF NOT EXISTS return_on DATE;
ALTER TABLE service_orders ADD COLUMN IF NOT EXISTS return_done_at TIMESTAMPTZ;
ALTER TABLE service_orders ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'store';
ALTER TABLE service_orders ADD COLUMN IF NOT EXISTS package_id BIGINT;
CREATE INDEX IF NOT EXISTS service_orders_return_idx ON service_orders(company_id, return_on) WHERE return_on IS NOT NULL AND return_done_at IS NULL;
CREATE INDEX IF NOT EXISTS service_orders_asset_idx ON service_orders(asset_id);

CREATE TABLE IF NOT EXISTS customer_packages (
  id          BIGSERIAL PRIMARY KEY,
  company_id  BIGINT NOT NULL REFERENCES companies(id),
  customer_id BIGINT NOT NULL REFERENCES customers(id),
  asset_id    BIGINT REFERENCES customer_assets(id),
  description TEXT NOT NULL,
  total_uses  INT NOT NULL CHECK (total_uses BETWEEN 1 AND 500),
  used_uses   INT NOT NULL DEFAULT 0,
  price       NUMERIC(14,2) NOT NULL DEFAULT 0,
  valid_until DATE,
  active      BOOLEAN NOT NULL DEFAULT true,
  created_by  BIGINT REFERENCES users(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (used_uses <= total_uses)
);
CREATE INDEX IF NOT EXISTS customer_packages_co_idx ON customer_packages(company_id, customer_id, active);

CREATE TABLE IF NOT EXISTS package_uses (
  id         BIGSERIAL PRIMARY KEY,
  package_id BIGINT NOT NULL REFERENCES customer_packages(id),
  company_id BIGINT NOT NULL REFERENCES companies(id),
  order_id   BIGINT REFERENCES service_orders(id),
  user_id    BIGINT REFERENCES users(id),
  note       TEXT,
  used_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE customers ADD COLUMN IF NOT EXISTS checkin_token TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS customers_checkin_token_uq ON customers(checkin_token) WHERE checkin_token IS NOT NULL;
CREATE TABLE IF NOT EXISTS gym_checkins (
  id          BIGSERIAL PRIMARY KEY,
  company_id  BIGINT NOT NULL REFERENCES companies(id),
  customer_id BIGINT NOT NULL REFERENCES customers(id),
  source      TEXT NOT NULL DEFAULT 'staff' CHECK (source IN ('staff', 'qr')),
  user_id     BIGINT REFERENCES users(id),
  at          TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS gym_checkins_co_idx ON gym_checkins(company_id, at);
CREATE INDEX IF NOT EXISTS gym_checkins_cu_idx ON gym_checkins(customer_id, at);

ALTER TABLE tab_items ADD COLUMN IF NOT EXISTS prep_status TEXT NOT NULL DEFAULT 'new';
ALTER TABLE tab_items ADD COLUMN IF NOT EXISTS prep_at TIMESTAMPTZ;
DO $$ BEGIN
  ALTER TABLE tab_items ADD CONSTRAINT tab_items_prep_chk CHECK (prep_status IN ('new', 'preparing', 'ready', 'served'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
-- itens ja lancados antes desta versao nao aparecem na cozinha
UPDATE tab_items SET prep_status = 'served' WHERE prep_status = 'new' AND created_at < now() - interval '1 minute';

ALTER TABLE companies ADD COLUMN IF NOT EXISTS booking_slug TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS companies_booking_slug_uq ON companies(lower(booking_slug)) WHERE booking_slug IS NOT NULL;
