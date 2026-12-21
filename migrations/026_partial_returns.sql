-- Devolucao parcial (so alguns itens da venda)
ALTER TABLE sale_items ADD COLUMN IF NOT EXISTS returned_qty NUMERIC(14,3) NOT NULL DEFAULT 0;
ALTER TABLE sales ADD COLUMN IF NOT EXISTS returned_total NUMERIC(14,2) NOT NULL DEFAULT 0;
CREATE TABLE IF NOT EXISTS sale_returns (
  id          BIGSERIAL PRIMARY KEY,
  company_id  BIGINT NOT NULL REFERENCES companies(id),
  sale_id     BIGINT NOT NULL REFERENCES sales(id),
  items       JSONB NOT NULL,
  amount      NUMERIC(14,2) NOT NULL,
  refund      TEXT NOT NULL,
  reason      TEXT NOT NULL,
  user_id     BIGINT REFERENCES users(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS sale_returns_sale_idx ON sale_returns(sale_id);
