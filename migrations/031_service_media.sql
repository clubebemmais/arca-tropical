-- Fotos e videos de antes e depois do servico (ordem de servico de veiculos, aparelhos e pets)
CREATE TABLE IF NOT EXISTS service_media (
  id          BIGSERIAL PRIMARY KEY,
  company_id  BIGINT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  order_id    BIGINT NOT NULL REFERENCES service_orders(id) ON DELETE CASCADE,
  stage       TEXT NOT NULL CHECK (stage IN ('before', 'after')),
  kind        TEXT NOT NULL CHECK (kind IN ('photo', 'video')),
  mime        TEXT NOT NULL,
  size        INT NOT NULL,
  data        BYTEA NOT NULL,
  caption     TEXT,
  created_by  BIGINT REFERENCES users(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS service_media_order_idx ON service_media(order_id, stage, id);
CREATE INDEX IF NOT EXISTS service_media_co_idx ON service_media(company_id);
-- Link para o cliente ver as fotos e videos da sua ordem de servico
ALTER TABLE service_orders ADD COLUMN IF NOT EXISTS media_token TEXT UNIQUE;
