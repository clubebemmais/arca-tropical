-- Ordens de servico e agendamentos, comandas e mesas, mensalidades dos clientes da loja e resumo do dia

CREATE TABLE IF NOT EXISTS service_orders (
  id            BIGSERIAL PRIMARY KEY,
  company_id    BIGINT NOT NULL REFERENCES companies(id),
  number        INT NOT NULL,
  kind          TEXT NOT NULL DEFAULT 'os' CHECK (kind IN ('os', 'agenda')),
  customer_id   BIGINT REFERENCES customers(id),
  customer_name TEXT NOT NULL,
  phone         TEXT,
  title         TEXT NOT NULL,
  equipment     TEXT,
  description   TEXT,
  scheduled_at  TIMESTAMPTZ,
  duration_min  INT NOT NULL DEFAULT 60,
  assigned_to   BIGINT REFERENCES users(id),
  status        TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'scheduled', 'in_progress', 'waiting', 'done', 'delivered', 'cancelled')),
  price         NUMERIC(14,2) NOT NULL DEFAULT 0,
  items         JSONB NOT NULL DEFAULT '[]',
  notes         TEXT,
  sale_id       BIGINT REFERENCES sales(id),
  created_by    BIGINT REFERENCES users(id),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  done_at       TIMESTAMPTZ,
  reminded_at   TIMESTAMPTZ,
  UNIQUE (company_id, number)
);
CREATE INDEX IF NOT EXISTS service_orders_co_idx ON service_orders(company_id, status, scheduled_at);

CREATE TABLE IF NOT EXISTS service_order_events (
  id         BIGSERIAL PRIMARY KEY,
  order_id   BIGINT NOT NULL REFERENCES service_orders(id) ON DELETE CASCADE,
  company_id BIGINT NOT NULL REFERENCES companies(id),
  status     TEXT NOT NULL,
  note       TEXT,
  user_id    BIGINT REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS dining_tables (
  id         BIGSERIAL PRIMARY KEY,
  company_id BIGINT NOT NULL REFERENCES companies(id),
  name       TEXT NOT NULL,
  seats      INT NOT NULL DEFAULT 4,
  active     BOOLEAN NOT NULL DEFAULT true,
  position   INT NOT NULL DEFAULT 0,
  UNIQUE (company_id, name)
);

CREATE TABLE IF NOT EXISTS tabs (
  id            BIGSERIAL PRIMARY KEY,
  company_id    BIGINT NOT NULL REFERENCES companies(id),
  table_id      BIGINT REFERENCES dining_tables(id),
  label         TEXT NOT NULL,
  customer_name TEXT,
  people        INT NOT NULL DEFAULT 1,
  status        TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed', 'cancelled')),
  opened_by     BIGINT REFERENCES users(id),
  opened_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  closed_at     TIMESTAMPTZ,
  sale_id       BIGINT REFERENCES sales(id)
);
CREATE INDEX IF NOT EXISTS tabs_open_idx ON tabs(company_id, status);
CREATE UNIQUE INDEX IF NOT EXISTS tabs_table_open_uq ON tabs(table_id) WHERE status = 'open' AND table_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS tab_items (
  id         BIGSERIAL PRIMARY KEY,
  tab_id     BIGINT NOT NULL REFERENCES tabs(id) ON DELETE CASCADE,
  company_id BIGINT NOT NULL REFERENCES companies(id),
  product_id BIGINT REFERENCES products(id),
  name       TEXT NOT NULL,
  quantity   NUMERIC(14,3) NOT NULL CHECK (quantity > 0),
  unit_price NUMERIC(14,2) NOT NULL,
  notes      TEXT,
  status     TEXT NOT NULL DEFAULT 'ordered' CHECK (status IN ('ordered', 'cancelled')),
  added_by   BIGINT REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE sales ADD COLUMN IF NOT EXISTS tab_id BIGINT REFERENCES tabs(id);
ALTER TABLE sales ADD COLUMN IF NOT EXISTS service_order_id BIGINT REFERENCES service_orders(id);

-- Mensalidades que a loja cobra dos proprios clientes
CREATE TABLE IF NOT EXISTS customer_plans (
  id          BIGSERIAL PRIMARY KEY,
  company_id  BIGINT NOT NULL REFERENCES companies(id),
  customer_id BIGINT NOT NULL REFERENCES customers(id),
  description TEXT NOT NULL,
  amount      NUMERIC(14,2) NOT NULL CHECK (amount > 0),
  due_day     INT NOT NULL CHECK (due_day BETWEEN 1 AND 28),
  starts_on   DATE NOT NULL DEFAULT CURRENT_DATE,
  active      BOOLEAN NOT NULL DEFAULT true,
  created_by  BIGINT REFERENCES users(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS customer_plans_co_idx ON customer_plans(company_id, active);

CREATE TABLE IF NOT EXISTS customer_plan_charges (
  id            BIGSERIAL PRIMARY KEY,
  company_id    BIGINT NOT NULL REFERENCES companies(id),
  plan_id       BIGINT NOT NULL REFERENCES customer_plans(id),
  customer_id   BIGINT NOT NULL REFERENCES customers(id),
  reference     TEXT NOT NULL,
  due_on        DATE NOT NULL,
  amount        NUMERIC(14,2) NOT NULL,
  status        TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'paid', 'cancelled')),
  pay_token     TEXT NOT NULL UNIQUE,
  mp_payment_id TEXT,
  qr_code       TEXT,
  qr_base64     TEXT,
  qr_expires_at TIMESTAMPTZ,
  paid_at       TIMESTAMPTZ,
  paid_method   TEXT,
  reminders     INT NOT NULL DEFAULT 0,
  last_reminder_at TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (plan_id, reference)
);
CREATE INDEX IF NOT EXISTS cpc_co_idx ON customer_plan_charges(company_id, status, due_on);
