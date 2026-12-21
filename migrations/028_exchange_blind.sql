-- Troca no balcao: o valor devolvido vira credito para a nova venda
ALTER TABLE sale_returns ADD COLUMN IF NOT EXISTS used_amount NUMERIC(14,2) NOT NULL DEFAULT 0;
ALTER TABLE sale_returns ADD COLUMN IF NOT EXISTS used_sale_id BIGINT REFERENCES sales(id);
ALTER TABLE sale_returns ADD COLUMN IF NOT EXISTS settled_at TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS sale_returns_open_idx ON sale_returns(company_id) WHERE refund = 'exchange' AND settled_at IS NULL;
ALTER TABLE payments ADD COLUMN IF NOT EXISTS exchange_id BIGINT REFERENCES sale_returns(id);
ALTER TABLE payments DROP CONSTRAINT IF EXISTS payments_method_check;
ALTER TABLE payments ADD CONSTRAINT payments_method_check CHECK (method IN ('cash','pix','debit','credit','transfer','store_credit','balance','exchange'));
