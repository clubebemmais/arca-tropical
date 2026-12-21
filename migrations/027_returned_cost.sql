-- custo devolvido (lucro certo nas devolucoes parciais)
ALTER TABLE sales ADD COLUMN IF NOT EXISTS returned_cost NUMERIC(14,2) NOT NULL DEFAULT 0;
