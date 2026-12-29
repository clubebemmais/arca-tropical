-- Boas-vindas e tutorial rapido no primeiro acesso de cada usuario
ALTER TABLE users ADD COLUMN IF NOT EXISTS welcome_seen_at TIMESTAMPTZ;
-- quem ja entrou antes desta versao nao ve as boas-vindas de novo
UPDATE users SET welcome_seen_at = now() WHERE welcome_seen_at IS NULL AND last_login_at IS NOT NULL;
