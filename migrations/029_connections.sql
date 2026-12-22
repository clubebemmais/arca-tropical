-- Integracoes automaticas: WhatsApp (API oficial), maquininha Point do Mercado Pago, pedidos do iFood,
-- pesquisa de satisfacao, agenda no Google Agenda (assinatura .ics), assistente com IA e alerta de risco de cancelamento.

-- Credenciais da loja (criptografadas pela aplicacao)
ALTER TABLE companies ADD COLUMN IF NOT EXISTS wa_token_enc TEXT;
ALTER TABLE companies ADD COLUMN IF NOT EXISTS ifood_merchant_id TEXT;
ALTER TABLE companies ADD COLUMN IF NOT EXISTS calendar_token TEXT UNIQUE;

-- WhatsApp: historico de envios automaticos
CREATE TABLE IF NOT EXISTS wa_messages (
  id          BIGSERIAL PRIMARY KEY,
  company_id  BIGINT NOT NULL REFERENCES companies(id),
  event       TEXT NOT NULL,
  to_phone    TEXT NOT NULL,
  ref         TEXT,
  status      TEXT NOT NULL DEFAULT 'sent' CHECK (status IN ('sent', 'failed', 'skipped')),
  error       TEXT,
  wa_id       TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS wa_messages_company_idx ON wa_messages(company_id, created_at DESC);
-- Evita mandar a mesma mensagem duas vezes (ex.: lembrete do mesmo dia)
CREATE UNIQUE INDEX IF NOT EXISTS wa_messages_once_idx ON wa_messages(company_id, event, ref) WHERE ref IS NOT NULL AND status = 'sent';

-- Maquininha Point (Orders API do Mercado Pago)
CREATE TABLE IF NOT EXISTS point_orders (
  id           BIGSERIAL PRIMARY KEY,
  company_id   BIGINT NOT NULL REFERENCES companies(id),
  client_uuid  UUID NOT NULL,
  terminal_id  TEXT NOT NULL,
  method       TEXT NOT NULL CHECK (method IN ('debit', 'credit')),
  installments INT NOT NULL DEFAULT 1,
  amount       NUMERIC(14,2) NOT NULL CHECK (amount > 0),
  mp_order_id  TEXT,
  status       TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'cancelled')),
  detail       TEXT,
  sale_id      BIGINT REFERENCES sales(id),
  created_by   BIGINT REFERENCES users(id),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  approved_at  TIMESTAMPTZ,
  UNIQUE (company_id, client_uuid)
);
ALTER TABLE payments ADD COLUMN IF NOT EXISTS point_order_id BIGINT REFERENCES point_orders(id);

-- iFood: pedidos recebidos (cada um vira uma comanda com os itens na tela da cozinha)
CREATE TABLE IF NOT EXISTS ifood_orders (
  id           BIGSERIAL PRIMARY KEY,
  company_id   BIGINT NOT NULL REFERENCES companies(id),
  ifood_id     TEXT NOT NULL UNIQUE,
  display_id   TEXT,
  order_type   TEXT,
  customer     TEXT,
  total        NUMERIC(14,2),
  status       TEXT NOT NULL DEFAULT 'placed',
  tab_id       BIGINT REFERENCES tabs(id),
  raw          JSONB,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ifood_orders_company_idx ON ifood_orders(company_id, created_at DESC);
ALTER TABLE tabs ADD COLUMN IF NOT EXISTS source TEXT;

-- Pesquisa de satisfacao (nota de 0 a 10 pelo link do comprovante)
ALTER TABLE sales ADD COLUMN IF NOT EXISTS survey_token TEXT UNIQUE;
CREATE TABLE IF NOT EXISTS sale_surveys (
  id          BIGSERIAL PRIMARY KEY,
  company_id  BIGINT NOT NULL REFERENCES companies(id),
  sale_id     BIGINT NOT NULL UNIQUE REFERENCES sales(id),
  seller_id   BIGINT REFERENCES users(id),
  score       INT NOT NULL CHECK (score BETWEEN 0 AND 10),
  comment     TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS sale_surveys_company_idx ON sale_surveys(company_id, created_at DESC);

-- Assistente com IA: registro de uso (limite diario por loja)
CREATE TABLE IF NOT EXISTS ai_questions (
  id          BIGSERIAL PRIMARY KEY,
  company_id  BIGINT NOT NULL REFERENCES companies(id),
  user_id     BIGINT REFERENCES users(id),
  question    TEXT NOT NULL,
  answer      TEXT,
  mode        TEXT NOT NULL DEFAULT 'ai',
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ai_questions_company_idx ON ai_questions(company_id, created_at DESC);

-- Alerta de risco de cancelamento: ultimo nivel conhecido de cada loja
ALTER TABLE companies ADD COLUMN IF NOT EXISTS health_level TEXT;
ALTER TABLE companies ADD COLUMN IF NOT EXISTS health_alerted_at TIMESTAMPTZ;
