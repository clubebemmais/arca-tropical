-- Area do revendedor: visitas do link, pagina propria, demonstracao para o cliente, niveis, contrato de parceria.

CREATE TABLE IF NOT EXISTS referral_visits (
  id          BIGSERIAL PRIMARY KEY,
  reseller_id BIGINT NOT NULL REFERENCES resellers(id),
  ip_hash     TEXT NOT NULL,
  source      TEXT NOT NULL DEFAULT 'link' CHECK (source IN ('link','page','demo')),
  day         DATE NOT NULL DEFAULT CURRENT_DATE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (reseller_id, ip_hash, source, day)
);
CREATE INDEX IF NOT EXISTS referral_visits_reseller_idx ON referral_visits(reseller_id, created_at);

CREATE TABLE IF NOT EXISTS demo_invites (
  id            BIGSERIAL PRIMARY KEY,
  reseller_id   BIGINT NOT NULL REFERENCES resellers(id),
  code          TEXT NOT NULL UNIQUE,
  prospect_name TEXT NOT NULL,
  prospect_phone TEXT,
  company_id    BIGINT,
  token_enc     TEXT NOT NULL,
  expires_at    TIMESTAMPTZ NOT NULL,
  opened_at     TIMESTAMPTZ,
  open_count    INT NOT NULL DEFAULT 0,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS demo_invites_reseller_idx ON demo_invites(reseller_id, id DESC);
ALTER TABLE companies ADD COLUMN IF NOT EXISTS demo_ref TEXT;

ALTER TABLE resellers ADD COLUMN IF NOT EXISTS contract_accepted_at TIMESTAMPTZ;
ALTER TABLE resellers ADD COLUMN IF NOT EXISTS contract_version TEXT;
ALTER TABLE resellers ADD COLUMN IF NOT EXISTS contract_ip TEXT;
ALTER TABLE resellers ADD COLUMN IF NOT EXISTS bio TEXT;
ALTER TABLE resellers ADD COLUMN IF NOT EXISTS city TEXT;

-- Niveis do revendedor (bonus de comissao recorrente por clientes ativos). Desligado ate o administrador ativar.
INSERT INTO system_settings (key, value) VALUES ('reseller_levels', '{"enabled":false,"levels":[{"name":"Bronze","min":0,"bonus":0},{"name":"Prata","min":10,"bonus":2},{"name":"Ouro","min":25,"bonus":5}]}')
ON CONFLICT (key) DO NOTHING;
