-- Integracao Mercado Pago (Checkout Pro: Pix, boleto e cartao)
ALTER TABLE subscription_payments ADD COLUMN IF NOT EXISTS checkout_url TEXT;
ALTER TABLE subscription_payments ADD COLUMN IF NOT EXISTS mp_preference_id TEXT;
ALTER TABLE subscription_payments ADD COLUMN IF NOT EXISTS gateway_status TEXT;

-- Registro dos avisos recebidos (auditoria e deduplicacao)
CREATE TABLE IF NOT EXISTS gateway_events (
  id           BIGSERIAL PRIMARY KEY,
  provider     TEXT NOT NULL,
  topic        TEXT,
  resource_id  TEXT,
  request_id   TEXT,
  status       TEXT,
  payload      JSONB,
  processed_at TIMESTAMPTZ,
  error        TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS gateway_events_resource_idx ON gateway_events(provider, resource_id);
