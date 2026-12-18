-- Faturas: a cobranca do sistema passa a se chamar "fatura" e pode reunir varios itens
-- (plano, parcelas do credito para o negocio, taxa de parcelamento). A fatura pode ser parcelada.
ALTER TABLE subscription_payments ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'subscription';
ALTER TABLE subscription_payments DROP CONSTRAINT IF EXISTS subscription_payments_kind_check;
ALTER TABLE subscription_payments ADD CONSTRAINT subscription_payments_kind_check CHECK (kind IN ('subscription','split','loan'));
ALTER TABLE subscription_payments ADD COLUMN IF NOT EXISTS parent_id BIGINT REFERENCES subscription_payments(id);
ALTER TABLE subscription_payments ADD COLUMN IF NOT EXISTS installment_no INT;
ALTER TABLE subscription_payments ADD COLUMN IF NOT EXISTS installment_count INT;
-- parte da fatura que remunera o plano (base de comissao do revendedor); NULL = valor total
ALTER TABLE subscription_payments ADD COLUMN IF NOT EXISTS commission_base NUMERIC(14,2);
ALTER TABLE subscription_payments DROP CONSTRAINT IF EXISTS subscription_payments_status_check;
ALTER TABLE subscription_payments ADD CONSTRAINT subscription_payments_status_check CHECK (status IN ('pending','confirmed','refunded','failed','fraud','split'));
CREATE INDEX IF NOT EXISTS subscription_payments_parent_idx ON subscription_payments(parent_id);

CREATE TABLE IF NOT EXISTS invoice_items (
  id           BIGSERIAL PRIMARY KEY,
  payment_id   BIGINT NOT NULL REFERENCES subscription_payments(id),
  company_id   BIGINT NOT NULL REFERENCES companies(id),
  kind         TEXT NOT NULL CHECK (kind IN ('plan','setup','loan','split_fee','split_part','adjust')),
  description  TEXT NOT NULL,
  amount       NUMERIC(14,2) NOT NULL,
  ref_id       BIGINT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS invoice_items_payment_idx ON invoice_items(payment_id);

-- Itens das faturas ja existentes (para que o detalhe da fatura mostre o plano)
INSERT INTO invoice_items (payment_id, company_id, kind, description, amount)
SELECT sp.id, sp.company_id, 'plan', 'Plano ' || pl.name, sp.amount
  FROM subscription_payments sp JOIN subscriptions s ON s.id = sp.subscription_id JOIN plans pl ON pl.id = s.plan_id
 WHERE NOT EXISTS (SELECT 1 FROM invoice_items i WHERE i.payment_id = sp.id);

-- Credito contratado: parcelas cobradas junto com a fatura do sistema
ALTER TABLE credit_requests ADD COLUMN IF NOT EXISTS contract JSONB;
CREATE TABLE IF NOT EXISTS credit_installments (
  id          BIGSERIAL PRIMARY KEY,
  request_id  BIGINT NOT NULL REFERENCES credit_requests(id),
  company_id  BIGINT NOT NULL REFERENCES companies(id),
  number      INT NOT NULL,
  total       INT NOT NULL,
  amount      NUMERIC(14,2) NOT NULL CHECK (amount > 0),
  due_date    DATE NOT NULL,
  status      TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled','billed','paid')),
  payment_id  BIGINT REFERENCES subscription_payments(id),
  paid_at     TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (request_id, number)
);
CREATE INDEX IF NOT EXISTS credit_installments_company_idx ON credit_installments(company_id, due_date);
CREATE INDEX IF NOT EXISTS credit_installments_payment_idx ON credit_installments(payment_id);

INSERT INTO system_settings (key, value) VALUES ('invoice', '{"split_enabled":true,"split_max":3,"split_fee_pct":0,"split_min_part":30}')
ON CONFLICT (key) DO NOTHING;
