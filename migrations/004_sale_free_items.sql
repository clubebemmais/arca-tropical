-- Itens avulsos no PDV (produto nao cadastrado, descricao e valor livres)
ALTER TABLE sale_items ALTER COLUMN product_id DROP NOT NULL;
ALTER TABLE sale_items ADD COLUMN IF NOT EXISTS description TEXT;
ALTER TABLE sale_items ADD CONSTRAINT sale_items_product_or_description CHECK (product_id IS NOT NULL OR (description IS NOT NULL AND length(trim(description)) > 0));
