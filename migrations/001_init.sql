-- ARCA TROPICAL SISTEMAS PRO - Schema inicial (Etapa 1)
-- Toda tabela de dados comerciais possui company_id com FK para companies.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- Marca/white label. O tenant padrao e a propria ARCA TROPICAL.
CREATE TABLE tenants (
  id            BIGSERIAL PRIMARY KEY,
  name          TEXT NOT NULL,
  brand_name    TEXT NOT NULL,
  logo_url      TEXT,
  primary_color TEXT DEFAULT '#0b2545',
  accent_color  TEXT DEFAULT '#13a36e',
  custom_domain TEXT UNIQUE,
  reseller_id   BIGINT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE plans (
  id              BIGSERIAL PRIMARY KEY,
  name            TEXT NOT NULL UNIQUE,
  description     TEXT,
  price_monthly   NUMERIC(14,2) NOT NULL CHECK (price_monthly >= 0),
  setup_fee       NUMERIC(14,2) NOT NULL DEFAULT 0,
  trial_days      INT NOT NULL DEFAULT 0,
  max_branches    INT NOT NULL CHECK (max_branches > 0),
  max_users       INT NOT NULL CHECK (max_users > 0),
  modules         TEXT[] NOT NULL DEFAULT '{}',
  is_custom       BOOLEAN NOT NULL DEFAULT false,
  active          BOOLEAN NOT NULL DEFAULT true,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE resellers (
  id             BIGSERIAL PRIMARY KEY,
  full_name      TEXT NOT NULL,
  document       TEXT NOT NULL UNIQUE,         -- CPF/CNPJ
  phone          TEXT,
  whatsapp       TEXT,
  email          TEXT NOT NULL UNIQUE,
  address        TEXT,
  pix_key        TEXT,
  bank_info      TEXT,
  code           TEXT NOT NULL UNIQUE,
  parent_reseller_id BIGINT REFERENCES resellers(id),
  white_label    BOOLEAN NOT NULL DEFAULT false,
  status         TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended','cancelled')),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE tenants ADD CONSTRAINT tenants_reseller_fk FOREIGN KEY (reseller_id) REFERENCES resellers(id);

CREATE TABLE companies (
  id                 BIGSERIAL PRIMARY KEY,
  tenant_id          BIGINT NOT NULL REFERENCES tenants(id),
  legal_name         TEXT NOT NULL,
  trade_name         TEXT NOT NULL,
  cnpj               TEXT UNIQUE,
  state_registration TEXT,
  city_registration  TEXT,
  tax_regime         TEXT,
  cnae               TEXT,
  phone              TEXT,
  whatsapp           TEXT,
  email              TEXT,
  zip                TEXT,
  street             TEXT,
  number             TEXT,
  complement         TEXT,
  district           TEXT,
  city               TEXT,
  state              CHAR(2),
  owner_name         TEXT,
  owner_cpf          TEXT,
  owner_phone        TEXT,
  owner_whatsapp     TEXT,
  owner_email        TEXT,
  owner_birthdate    DATE,
  reseller_id        BIGINT REFERENCES resellers(id),
  status             TEXT NOT NULL DEFAULT 'pending'
                     CHECK (status IN ('pending','active','overdue','suspended','blocked','cancelled')),
  notes              TEXT,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX companies_status_idx ON companies(status);
CREATE INDEX companies_reseller_idx ON companies(reseller_id);

CREATE TABLE branches (
  id          BIGSERIAL PRIMARY KEY,
  company_id  BIGINT NOT NULL REFERENCES companies(id),
  name        TEXT NOT NULL,
  address     TEXT,
  active      BOOLEAN NOT NULL DEFAULT true,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX branches_company_idx ON branches(company_id);

CREATE TABLE roles (
  id    BIGSERIAL PRIMARY KEY,
  code  TEXT NOT NULL UNIQUE,
  name  TEXT NOT NULL
);
CREATE TABLE permissions (
  id    BIGSERIAL PRIMARY KEY,
  code  TEXT NOT NULL UNIQUE,
  name  TEXT NOT NULL
);

CREATE TABLE users (
  id                    BIGSERIAL PRIMARY KEY,
  company_id            BIGINT REFERENCES companies(id),   -- NULL para admin/revendedor
  reseller_id           BIGINT REFERENCES resellers(id),
  role                  TEXT NOT NULL REFERENCES roles(code),
  name                  TEXT NOT NULL,
  username              TEXT,
  email                 TEXT NOT NULL UNIQUE,
  password_hash         TEXT NOT NULL,
  must_change_password  BOOLEAN NOT NULL DEFAULT true,
  totp_secret           TEXT,
  totp_enabled          BOOLEAN NOT NULL DEFAULT false,
  permissions           TEXT[] NOT NULL DEFAULT '{}',
  status                TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended','blocked','deleted')),
  failed_logins         INT NOT NULL DEFAULT 0,
  locked_until          TIMESTAMPTZ,
  last_login_at         TIMESTAMPTZ,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (role NOT IN ('owner','manager','cashier','stockist','finance','seller') OR company_id IS NOT NULL),
  CHECK (role <> 'reseller' OR reseller_id IS NOT NULL)
);
CREATE INDEX users_company_idx ON users(company_id);

CREATE TABLE user_sessions (
  id           BIGSERIAL PRIMARY KEY,
  user_id      BIGINT NOT NULL REFERENCES users(id),
  token_hash   TEXT NOT NULL UNIQUE,
  ip           TEXT,
  user_agent   TEXT,
  mfa_passed   BOOLEAN NOT NULL DEFAULT false,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at   TIMESTAMPTZ NOT NULL,
  revoked_at   TIMESTAMPTZ
);
CREATE INDEX user_sessions_user_idx ON user_sessions(user_id);

CREATE TABLE password_resets (
  id          BIGSERIAL PRIMARY KEY,
  user_id     BIGINT NOT NULL REFERENCES users(id),
  token_hash  TEXT NOT NULL UNIQUE,
  expires_at  TIMESTAMPTZ NOT NULL,
  used_at     TIMESTAMPTZ
);

CREATE TABLE access_logs (
  id          BIGSERIAL PRIMARY KEY,
  user_id     BIGINT REFERENCES users(id),
  email       TEXT,
  success     BOOLEAN NOT NULL,
  reason      TEXT,
  ip          TEXT,
  user_agent  TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE coupons (
  id            BIGSERIAL PRIMARY KEY,
  code          TEXT NOT NULL UNIQUE,
  percent_off   NUMERIC(5,2) CHECK (percent_off BETWEEN 0 AND 100),
  amount_off    NUMERIC(14,2) CHECK (amount_off >= 0),
  valid_until   DATE,
  max_uses      INT,
  used_count    INT NOT NULL DEFAULT 0,
  active        BOOLEAN NOT NULL DEFAULT true,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE subscriptions (
  id               BIGSERIAL PRIMARY KEY,
  company_id       BIGINT NOT NULL REFERENCES companies(id),
  plan_id          BIGINT NOT NULL REFERENCES plans(id),
  status           TEXT NOT NULL CHECK (status IN ('trial','pending','active','expiring','overdue','suspended','cancelled','ended')),
  billing_cycle    TEXT NOT NULL DEFAULT 'monthly' CHECK (billing_cycle IN ('monthly','quarterly','semiannual','annual')),
  price            NUMERIC(14,2) NOT NULL,
  discount         NUMERIC(14,2) NOT NULL DEFAULT 0,
  coupon_id        BIGINT REFERENCES coupons(id),
  payment_method   TEXT,
  contracted_at    DATE NOT NULL DEFAULT CURRENT_DATE,
  activated_at     DATE,
  current_period_end DATE,
  grace_days       INT NOT NULL DEFAULT 5,
  reseller_id      BIGINT REFERENCES resellers(id),
  notes            TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX subscriptions_one_open_per_company
  ON subscriptions(company_id) WHERE status NOT IN ('cancelled','ended');
CREATE INDEX subscriptions_status_idx ON subscriptions(status);

CREATE TABLE subscription_payments (
  id               BIGSERIAL PRIMARY KEY,
  subscription_id  BIGINT NOT NULL REFERENCES subscriptions(id),
  company_id       BIGINT NOT NULL REFERENCES companies(id),
  amount           NUMERIC(14,2) NOT NULL CHECK (amount > 0),
  due_date         DATE NOT NULL,
  paid_at          TIMESTAMPTZ,
  method           TEXT,
  status           TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','confirmed','refunded','failed','fraud')),
  gateway_ref      TEXT UNIQUE,
  is_first         BOOLEAN NOT NULL DEFAULT false,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX subscription_payments_company_idx ON subscription_payments(company_id);

CREATE TABLE reseller_clients (
  id           BIGSERIAL PRIMARY KEY,
  reseller_id  BIGINT NOT NULL REFERENCES resellers(id),
  company_id   BIGINT NOT NULL UNIQUE REFERENCES companies(id),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE commission_rules (
  id                 BIGSERIAL PRIMARY KEY,
  first_sale_pct     NUMERIC(5,2) NOT NULL DEFAULT 30,
  recurring_pct      NUMERIC(5,2) NOT NULL DEFAULT 20,
  referral_pct       NUMERIC(5,2) NOT NULL DEFAULT 5,
  fixed_amount       NUMERIC(14,2) NOT NULL DEFAULT 0,
  release_days       INT NOT NULL DEFAULT 30,
  min_withdrawal     NUMERIC(14,2) NOT NULL DEFAULT 50,
  active             BOOLEAN NOT NULL DEFAULT true,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE commissions (
  id                       BIGSERIAL PRIMARY KEY,
  reseller_id              BIGINT NOT NULL REFERENCES resellers(id),
  company_id               BIGINT NOT NULL REFERENCES companies(id),
  subscription_payment_id  BIGINT NOT NULL REFERENCES subscription_payments(id),
  kind                     TEXT NOT NULL CHECK (kind IN ('first_sale','recurring','referral','bonus','chargeback')),
  base_amount              NUMERIC(14,2) NOT NULL,
  pct                      NUMERIC(5,2) NOT NULL,
  amount                   NUMERIC(14,2) NOT NULL,
  status                   TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','available','paid','reversed')),
  release_at               DATE NOT NULL,
  withdrawal_id            BIGINT,
  created_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (subscription_payment_id, reseller_id, kind)
);

CREATE TABLE withdrawals (
  id            BIGSERIAL PRIMARY KEY,
  reseller_id   BIGINT NOT NULL REFERENCES resellers(id),
  amount        NUMERIC(14,2) NOT NULL CHECK (amount > 0),
  status        TEXT NOT NULL DEFAULT 'requested' CHECK (status IN ('requested','approved','paid','rejected')),
  requested_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  decided_at    TIMESTAMPTZ,
  decided_by    BIGINT REFERENCES users(id),
  notes         TEXT
);
ALTER TABLE commissions ADD CONSTRAINT commissions_withdrawal_fk FOREIGN KEY (withdrawal_id) REFERENCES withdrawals(id);

-- ====== Dados da loja (sempre com company_id) ======
CREATE TABLE categories (
  id BIGSERIAL PRIMARY KEY, company_id BIGINT NOT NULL REFERENCES companies(id),
  name TEXT NOT NULL, UNIQUE (company_id, name)
);
CREATE TABLE brands (
  id BIGSERIAL PRIMARY KEY, company_id BIGINT NOT NULL REFERENCES companies(id),
  name TEXT NOT NULL, UNIQUE (company_id, name)
);

CREATE TABLE products (
  id            BIGSERIAL PRIMARY KEY,
  company_id    BIGINT NOT NULL REFERENCES companies(id),
  name          TEXT NOT NULL,
  internal_code TEXT,
  barcode       TEXT,
  sku           TEXT,
  category_id   BIGINT REFERENCES categories(id),
  brand_id      BIGINT REFERENCES brands(id),
  description   TEXT,
  photo_url     TEXT,
  unit          TEXT NOT NULL DEFAULT 'UN',
  cost          NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (cost >= 0),
  price         NUMERIC(14,2) NOT NULL CHECK (price >= 0),
  min_stock     NUMERIC(14,3) NOT NULL DEFAULT 0,
  max_stock     NUMERIC(14,3),
  ncm           TEXT,
  cest          TEXT,
  fiscal_origin TEXT,
  active        BOOLEAN NOT NULL DEFAULT true,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (company_id, barcode),
  UNIQUE (company_id, sku)
);
CREATE INDEX products_company_name_idx ON products(company_id, name);

CREATE TABLE stock (
  id          BIGSERIAL PRIMARY KEY,
  company_id  BIGINT NOT NULL REFERENCES companies(id),
  branch_id   BIGINT NOT NULL REFERENCES branches(id),
  product_id  BIGINT NOT NULL REFERENCES products(id),
  quantity    NUMERIC(14,3) NOT NULL DEFAULT 0,
  UNIQUE (branch_id, product_id)
);
CREATE INDEX stock_company_idx ON stock(company_id);

CREATE TABLE stock_movements (
  id          BIGSERIAL PRIMARY KEY,
  company_id  BIGINT NOT NULL REFERENCES companies(id),
  branch_id   BIGINT NOT NULL REFERENCES branches(id),
  product_id  BIGINT NOT NULL REFERENCES products(id),
  kind        TEXT NOT NULL CHECK (kind IN ('in','out','adjust','sale','sale_cancel','return','transfer_in','transfer_out','inventory')),
  quantity    NUMERIC(14,3) NOT NULL,
  balance_after NUMERIC(14,3) NOT NULL,
  lot         TEXT,
  expires_on  DATE,
  reference   TEXT,
  user_id     BIGINT REFERENCES users(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX stock_movements_company_idx ON stock_movements(company_id, created_at);

CREATE TABLE customers (
  id            BIGSERIAL PRIMARY KEY,
  company_id    BIGINT NOT NULL REFERENCES companies(id),
  name          TEXT NOT NULL,
  document      TEXT,
  email         TEXT,
  phone         TEXT,
  whatsapp      TEXT,
  address       TEXT,
  credit_limit  NUMERIC(14,2) NOT NULL DEFAULT 0,
  loyalty_points INT NOT NULL DEFAULT 0,
  active        BOOLEAN NOT NULL DEFAULT true,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (company_id, document)
);

CREATE TABLE suppliers (
  id          BIGSERIAL PRIMARY KEY,
  company_id  BIGINT NOT NULL REFERENCES companies(id),
  name        TEXT NOT NULL,
  document    TEXT,
  email       TEXT,
  phone       TEXT,
  address     TEXT,
  active      BOOLEAN NOT NULL DEFAULT true,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (company_id, document)
);

CREATE TABLE cash_registers (
  id              BIGSERIAL PRIMARY KEY,
  company_id      BIGINT NOT NULL REFERENCES companies(id),
  branch_id       BIGINT NOT NULL REFERENCES branches(id),
  opened_by       BIGINT NOT NULL REFERENCES users(id),
  closed_by       BIGINT REFERENCES users(id),
  opening_amount  NUMERIC(14,2) NOT NULL DEFAULT 0,
  expected_amount NUMERIC(14,2),
  closing_amount  NUMERIC(14,2),
  difference      NUMERIC(14,2),
  status          TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed')),
  opened_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  closed_at       TIMESTAMPTZ
);
CREATE UNIQUE INDEX cash_registers_one_open_per_branch ON cash_registers(branch_id) WHERE status = 'open';

CREATE TABLE sales (
  id               BIGSERIAL PRIMARY KEY,
  company_id       BIGINT NOT NULL REFERENCES companies(id),
  branch_id        BIGINT NOT NULL REFERENCES branches(id),
  cash_register_id BIGINT REFERENCES cash_registers(id),
  customer_id      BIGINT REFERENCES customers(id),
  seller_id        BIGINT REFERENCES users(id),
  client_uuid      UUID NOT NULL,     -- chave de idempotencia (fila offline do PDV)
  subtotal         NUMERIC(14,2) NOT NULL,
  discount         NUMERIC(14,2) NOT NULL DEFAULT 0,
  total            NUMERIC(14,2) NOT NULL,
  cost_total       NUMERIC(14,2) NOT NULL DEFAULT 0,
  paid             NUMERIC(14,2) NOT NULL,
  change           NUMERIC(14,2) NOT NULL DEFAULT 0,
  status           TEXT NOT NULL DEFAULT 'completed' CHECK (status IN ('completed','cancelled','returned')),
  cancelled_by     BIGINT REFERENCES users(id),
  cancel_reason    TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (company_id, client_uuid)
);
CREATE INDEX sales_company_created_idx ON sales(company_id, created_at);

CREATE TABLE sale_items (
  id          BIGSERIAL PRIMARY KEY,
  company_id  BIGINT NOT NULL REFERENCES companies(id),
  sale_id     BIGINT NOT NULL REFERENCES sales(id),
  product_id  BIGINT NOT NULL REFERENCES products(id),
  quantity    NUMERIC(14,3) NOT NULL CHECK (quantity > 0),
  unit_price  NUMERIC(14,2) NOT NULL,
  unit_cost   NUMERIC(14,2) NOT NULL,
  discount    NUMERIC(14,2) NOT NULL DEFAULT 0,
  total       NUMERIC(14,2) NOT NULL
);
CREATE INDEX sale_items_sale_idx ON sale_items(sale_id);

CREATE TABLE payments (
  id          BIGSERIAL PRIMARY KEY,
  company_id  BIGINT NOT NULL REFERENCES companies(id),
  sale_id     BIGINT NOT NULL REFERENCES sales(id),
  method      TEXT NOT NULL CHECK (method IN ('cash','pix','debit','credit','transfer','store_credit')),
  amount      NUMERIC(14,2) NOT NULL CHECK (amount > 0),
  installments INT NOT NULL DEFAULT 1
);

CREATE TABLE cash_movements (
  id               BIGSERIAL PRIMARY KEY,
  company_id       BIGINT NOT NULL REFERENCES companies(id),
  cash_register_id BIGINT NOT NULL REFERENCES cash_registers(id),
  kind             TEXT NOT NULL CHECK (kind IN ('opening','sale','withdrawal','supply','cancel','closing')),
  method           TEXT NOT NULL DEFAULT 'cash',
  amount           NUMERIC(14,2) NOT NULL,
  sale_id          BIGINT REFERENCES sales(id),
  notes            TEXT,
  user_id          BIGINT REFERENCES users(id),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE purchases (
  id           BIGSERIAL PRIMARY KEY,
  company_id   BIGINT NOT NULL REFERENCES companies(id),
  branch_id    BIGINT NOT NULL REFERENCES branches(id),
  supplier_id  BIGINT REFERENCES suppliers(id),
  status       TEXT NOT NULL DEFAULT 'ordered' CHECK (status IN ('quote','ordered','received','cancelled')),
  total        NUMERIC(14,2) NOT NULL DEFAULT 0,
  received_at  TIMESTAMPTZ,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE purchase_items (
  id           BIGSERIAL PRIMARY KEY,
  company_id   BIGINT NOT NULL REFERENCES companies(id),
  purchase_id  BIGINT NOT NULL REFERENCES purchases(id),
  product_id   BIGINT NOT NULL REFERENCES products(id),
  quantity     NUMERIC(14,3) NOT NULL CHECK (quantity > 0),
  unit_cost    NUMERIC(14,2) NOT NULL
);

CREATE TABLE accounts_payable (
  id           BIGSERIAL PRIMARY KEY,
  company_id   BIGINT NOT NULL REFERENCES companies(id),
  supplier_id  BIGINT REFERENCES suppliers(id),
  purchase_id  BIGINT REFERENCES purchases(id),
  description  TEXT NOT NULL,
  cost_center  TEXT,
  amount       NUMERIC(14,2) NOT NULL CHECK (amount > 0),
  due_date     DATE NOT NULL,
  paid_at      DATE,
  status       TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','paid','cancelled')),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE accounts_receivable (
  id           BIGSERIAL PRIMARY KEY,
  company_id   BIGINT NOT NULL REFERENCES companies(id),
  customer_id  BIGINT REFERENCES customers(id),
  sale_id      BIGINT REFERENCES sales(id),
  description  TEXT NOT NULL,
  amount       NUMERIC(14,2) NOT NULL CHECK (amount > 0),
  due_date     DATE NOT NULL,
  received_at  DATE,
  status       TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','received','cancelled')),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE financial_transactions (
  id           BIGSERIAL PRIMARY KEY,
  company_id   BIGINT NOT NULL REFERENCES companies(id),
  kind         TEXT NOT NULL CHECK (kind IN ('income','expense','transfer')),
  category     TEXT,
  cost_center  TEXT,
  description  TEXT NOT NULL,
  amount       NUMERIC(14,2) NOT NULL CHECK (amount > 0),
  occurred_on  DATE NOT NULL DEFAULT CURRENT_DATE,
  source       TEXT,   -- 'sale', 'payable', 'receivable', 'manual'
  source_id    BIGINT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX financial_transactions_company_idx ON financial_transactions(company_id, occurred_on);

CREATE TABLE backups (
  id            BIGSERIAL PRIMARY KEY,
  kind          TEXT NOT NULL CHECK (kind IN ('daily','weekly','monthly','manual','company')),
  company_id    BIGINT REFERENCES companies(id),
  file_path     TEXT,
  size_bytes    BIGINT,
  sha256        TEXT,
  status        TEXT NOT NULL DEFAULT 'running' CHECK (status IN ('running','verified','failed')),
  error         TEXT,
  started_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at   TIMESTAMPTZ,
  created_by    BIGINT REFERENCES users(id)
);

CREATE TABLE audit_logs (
  id          BIGSERIAL PRIMARY KEY,
  company_id  BIGINT REFERENCES companies(id),
  user_id     BIGINT REFERENCES users(id),
  action      TEXT NOT NULL,
  entity      TEXT,
  entity_id   TEXT,
  data        JSONB,
  ip          TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX audit_logs_company_idx ON audit_logs(company_id, created_at);

CREATE TABLE notifications (
  id          BIGSERIAL PRIMARY KEY,
  company_id  BIGINT REFERENCES companies(id),
  user_id     BIGINT REFERENCES users(id),
  kind        TEXT NOT NULL,
  title       TEXT NOT NULL,
  body        TEXT,
  read_at     TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE system_settings (
  key    TEXT PRIMARY KEY,
  value  JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ====== Dados iniciais ======
INSERT INTO tenants (name, brand_name) VALUES ('ARCA TROPICAL', 'ARCA TROPICAL SISTEMAS PRO');

INSERT INTO roles (code, name) VALUES
 ('admin','Administrador'),('reseller','Revendedor'),('owner','Cliente (proprietário)'),
 ('manager','Gerente'),('cashier','Operador de caixa'),('stockist','Estoquista'),
 ('finance','Financeiro'),('seller','Vendedor');

INSERT INTO permissions (code, name) VALUES
 ('sales.view','Visualizar vendas'),('sales.create','Realizar vendas'),
 ('sales.discount','Aplicar descontos'),('sales.cancel','Cancelar vendas'),
 ('finance.view','Consultar financeiro'),('products.edit','Alterar produtos'),
 ('stock.view','Consultar estoque'),('staff.manage','Gerenciar funcionários'),
 ('reports.view','Visualizar relatórios');

INSERT INTO plans (name, description, price_monthly, trial_days, max_branches, max_users, modules) VALUES
 ('START','Para a loja que está começando',49.90,7,1,2,
   ARRAY['products','stock','sales','cash','customers']),
 ('PROFISSIONAL','Gestão completa com financeiro',89.90,7,3,5,
   ARRAY['products','stock','sales','cash','customers','finance','reports','purchases','suppliers','commissions','advanced_dashboard']),
 ('PREMIUM','Todos os módulos e multiempresa',149.90,7,10,15,
   ARRAY['products','stock','sales','cash','customers','finance','reports','purchases','suppliers','commissions','advanced_dashboard','multi_company','advanced_reports','integrations','priority_support']);

INSERT INTO commission_rules DEFAULT VALUES;

INSERT INTO system_settings (key, value) VALUES
 ('subscription', '{"grace_days":5,"warn_days_before":[7,3,1]}'),
 ('backup_retention', '{"daily":30,"weekly":12,"monthly":12}');
