-- Produtos: variacoes (grade), kits, promocao com data, preco de atacado, fornecedor principal,
-- fotos enviadas pela loja e historico de precos.
ALTER TABLE products
  ADD COLUMN kind TEXT NOT NULL DEFAULT 'simple' CHECK (kind IN ('simple', 'kit', 'group')),
  ADD COLUMN parent_id BIGINT REFERENCES products(id),
  ADD COLUMN variant_attrs JSONB,
  ADD COLUMN promo_price NUMERIC(14,2) CHECK (promo_price >= 0),
  ADD COLUMN promo_start DATE,
  ADD COLUMN promo_end DATE,
  ADD COLUMN wholesale_price NUMERIC(14,2) CHECK (wholesale_price >= 0),
  ADD COLUMN wholesale_min_qty NUMERIC(14,3) CHECK (wholesale_min_qty > 0),
  ADD COLUMN supplier_id BIGINT REFERENCES suppliers(id);
ALTER TABLE products ADD CONSTRAINT products_promo_dates CHECK (promo_start IS NULL OR promo_end IS NULL OR promo_end >= promo_start);
CREATE INDEX products_parent_idx ON products(parent_id) WHERE parent_id IS NOT NULL;

-- Kit / combo: ao vender o kit, o estoque sai dos componentes
CREATE TABLE product_kit_items (
  id          BIGSERIAL PRIMARY KEY,
  company_id  BIGINT NOT NULL REFERENCES companies(id),
  kit_id      BIGINT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  product_id  BIGINT NOT NULL REFERENCES products(id),
  quantity    NUMERIC(14,3) NOT NULL CHECK (quantity > 0),
  UNIQUE (kit_id, product_id)
);
CREATE INDEX product_kit_items_kit_idx ON product_kit_items(kit_id);

-- Composicao do kit no momento da venda (para estornar o estoque certo)
ALTER TABLE sale_items ADD COLUMN components JSONB;

-- Foto enviada pela loja (reduzida no aparelho antes do envio)
CREATE TABLE product_photos (
  product_id  BIGINT PRIMARY KEY REFERENCES products(id) ON DELETE CASCADE,
  company_id  BIGINT NOT NULL REFERENCES companies(id),
  mime        TEXT NOT NULL,
  data        BYTEA NOT NULL,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Historico de preco e custo (gravado automaticamente a cada alteracao)
CREATE TABLE product_price_history (
  id          BIGSERIAL PRIMARY KEY,
  company_id  BIGINT NOT NULL REFERENCES companies(id),
  product_id  BIGINT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  old_price   NUMERIC(14,2),
  new_price   NUMERIC(14,2),
  old_cost    NUMERIC(14,2),
  new_cost    NUMERIC(14,2),
  user_id     BIGINT,
  source      TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX product_price_history_idx ON product_price_history(product_id, id DESC);

CREATE OR REPLACE FUNCTION arca_price_history() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'INSERT' OR NEW.price IS DISTINCT FROM OLD.price OR NEW.cost IS DISTINCT FROM OLD.cost THEN
    INSERT INTO product_price_history (company_id, product_id, old_price, new_price, old_cost, new_cost, user_id, source)
    VALUES (NEW.company_id, NEW.id,
            CASE WHEN TG_OP = 'UPDATE' THEN OLD.price END, NEW.price,
            CASE WHEN TG_OP = 'UPDATE' THEN OLD.cost END, NEW.cost,
            NULLIF(current_setting('arca.user_id', true), '')::bigint,
            COALESCE(NULLIF(current_setting('arca.source', true), ''), CASE WHEN TG_OP = 'INSERT' THEN 'cadastro' ELSE 'alteração' END));
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
CREATE TRIGGER products_price_history AFTER INSERT OR UPDATE OF price, cost ON products
  FOR EACH ROW EXECUTE FUNCTION arca_price_history();
