-- Miniaturas das fotos dos produtos (listas, PDV e catalogo carregam a versao pequena)
ALTER TABLE product_photos ADD COLUMN IF NOT EXISTS thumb_mime TEXT;
ALTER TABLE product_photos ADD COLUMN IF NOT EXISTS thumb_data BYTEA;
