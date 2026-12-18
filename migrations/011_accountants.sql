-- Area do contador: contador parceiro (cadastro de parceiro com tipo "accountant", reaproveita codigo de
-- indicacao, comissoes e saques), vinculo de acesso as lojas, troca de documentos e pendencias.
INSERT INTO roles (code, name) VALUES ('accountant', 'Contador') ON CONFLICT (code) DO NOTHING;

ALTER TABLE resellers ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'reseller';
ALTER TABLE resellers DROP CONSTRAINT IF EXISTS resellers_kind_check;
ALTER TABLE resellers ADD CONSTRAINT resellers_kind_check CHECK (kind IN ('reseller','accountant'));
ALTER TABLE resellers ADD COLUMN IF NOT EXISTS crc TEXT;
ALTER TABLE resellers ADD COLUMN IF NOT EXISTS firm_name TEXT;

ALTER TABLE users DROP CONSTRAINT IF EXISTS users_accountant_reseller;
ALTER TABLE users ADD CONSTRAINT users_accountant_reseller CHECK (role <> 'accountant' OR reseller_id IS NOT NULL);

-- Acesso do contador a uma loja (concedido pelo proprietario, que pode retirar a qualquer momento)
CREATE TABLE IF NOT EXISTS accountant_links (
  id            BIGSERIAL PRIMARY KEY,
  accountant_id BIGINT NOT NULL REFERENCES resellers(id),
  company_id    BIGINT NOT NULL REFERENCES companies(id),
  status        TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','revoked')),
  perms         JSONB NOT NULL DEFAULT '{"closing":true,"documents":true,"hr":true,"hr_salary":false}',
  source        TEXT NOT NULL DEFAULT 'invite' CHECK (source IN ('invite','referral')),
  created_by    BIGINT REFERENCES users(id),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  revoked_at    TIMESTAMPTZ,
  revoked_by    BIGINT REFERENCES users(id)
);
CREATE UNIQUE INDEX IF NOT EXISTS accountant_links_one_active ON accountant_links(accountant_id, company_id) WHERE status = 'active';
CREATE INDEX IF NOT EXISTS accountant_links_company_idx ON accountant_links(company_id);

-- Documentos trocados entre loja e contador (guias, holerites, notas, comprovantes...)
CREATE TABLE IF NOT EXISTS acc_documents (
  id            BIGSERIAL PRIMARY KEY,
  company_id    BIGINT NOT NULL REFERENCES companies(id),
  accountant_id BIGINT NOT NULL REFERENCES resellers(id),
  direction     TEXT NOT NULL CHECK (direction IN ('to_store','to_accountant')),
  category      TEXT NOT NULL,
  title         TEXT NOT NULL,
  competence    TEXT,                -- AAAA-MM
  due_date      DATE,
  amount        NUMERIC(14,2),
  notes         TEXT,
  status        TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','seen','paid','archived')),
  file_name     TEXT NOT NULL,
  mime          TEXT NOT NULL,
  size          INT NOT NULL,
  sha256        TEXT NOT NULL,
  data          BYTEA NOT NULL,
  request_id    BIGINT,
  uploaded_by   BIGINT REFERENCES users(id),
  seen_at       TIMESTAMPTZ,
  paid_at       TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS acc_documents_company_idx ON acc_documents(company_id, created_at DESC);

-- Pendencias: o contador pede algo, a loja responde (e o inverso)
CREATE TABLE IF NOT EXISTS acc_requests (
  id            BIGSERIAL PRIMARY KEY,
  company_id    BIGINT NOT NULL REFERENCES companies(id),
  accountant_id BIGINT NOT NULL REFERENCES resellers(id),
  opened_by_side TEXT NOT NULL CHECK (opened_by_side IN ('accountant','store')),
  title         TEXT NOT NULL,
  due_date      DATE,
  status        TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','answered','done','cancelled')),
  created_by    BIGINT REFERENCES users(id),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS acc_requests_company_idx ON acc_requests(company_id, status);
CREATE TABLE IF NOT EXISTS acc_messages (
  id          BIGSERIAL PRIMARY KEY,
  request_id  BIGINT NOT NULL REFERENCES acc_requests(id),
  company_id  BIGINT NOT NULL REFERENCES companies(id),
  side        TEXT NOT NULL CHECK (side IN ('accountant','store')),
  author_id   BIGINT REFERENCES users(id),
  author_name TEXT,
  body        TEXT NOT NULL,
  document_id BIGINT REFERENCES acc_documents(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS acc_messages_request_idx ON acc_messages(request_id, id);
