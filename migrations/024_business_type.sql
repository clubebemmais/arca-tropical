-- Tipo de comercio da loja: o painel, o menu e os atalhos se adaptam ao negocio
ALTER TABLE companies ADD COLUMN IF NOT EXISTS business_type TEXT;
ALTER TABLE companies ADD COLUMN IF NOT EXISTS business_show_all BOOLEAN NOT NULL DEFAULT false;
