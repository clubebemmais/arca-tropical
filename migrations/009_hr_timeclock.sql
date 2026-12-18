-- Departamento pessoal e ponto eletronico (controle interno da loja)
INSERT INTO permissions (code, name) VALUES ('hr.manage', 'Departamento pessoal e ponto') ON CONFLICT DO NOTHING;

-- Ficha do colaborador e jornada de trabalho (um registro por usuario da loja)
CREATE TABLE hr_profiles (
  user_id         BIGINT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  company_id      BIGINT NOT NULL REFERENCES companies(id),
  cpf             TEXT,
  job_title       TEXT,
  admission_date  DATE,
  salary          NUMERIC(14,2) CHECK (salary >= 0),
  phone           TEXT,
  -- minutos esperados por dia da semana: 0=domingo ... 6=sabado (padrao 44h: seg-sex 8h, sab 4h)
  schedule        JSONB NOT NULL DEFAULT '{"0":0,"1":480,"2":480,"3":480,"4":480,"5":480,"6":240}',
  start_time      TEXT CHECK (start_time IS NULL OR start_time ~ '^[0-2][0-9]:[0-5][0-9]$'),
  tolerance_min   INT NOT NULL DEFAULT 10 CHECK (tolerance_min BETWEEN 0 AND 60),
  clock_enabled   BOOLEAN NOT NULL DEFAULT true,
  require_location BOOLEAN NOT NULL DEFAULT false,
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX hr_profiles_company_idx ON hr_profiles(company_id);

-- Marcacoes de ponto. Nunca sao apagadas: correcoes geram nova marcacao e a anterior e anulada com motivo.
CREATE TABLE time_entries (
  id          BIGSERIAL PRIMARY KEY,
  company_id  BIGINT NOT NULL REFERENCES companies(id),
  user_id     BIGINT NOT NULL REFERENCES users(id),
  nsr         BIGINT NOT NULL,                       -- numero sequencial do registro na empresa
  at          TIMESTAMPTZ NOT NULL,
  source      TEXT NOT NULL CHECK (source IN ('self','manual','request')),
  ip          TEXT,
  user_agent  TEXT,
  lat         NUMERIC(9,6),
  lng         NUMERIC(9,6),
  accuracy_m  INT,
  note        TEXT,
  created_by  BIGINT REFERENCES users(id),
  voided_at   TIMESTAMPTZ,
  voided_by   BIGINT REFERENCES users(id),
  void_reason TEXT,
  hash        TEXT NOT NULL,                         -- encadeado com a marcacao anterior da empresa
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (company_id, nsr)
);
CREATE INDEX time_entries_user_idx ON time_entries(company_id, user_id, at);

-- Dias com abono, folga, atestado ou ferias: o dia nao gera debito de horas
CREATE TABLE time_day_notes (
  id          BIGSERIAL PRIMARY KEY,
  company_id  BIGINT NOT NULL REFERENCES companies(id),
  user_id     BIGINT NOT NULL REFERENCES users(id),
  day         DATE NOT NULL,
  kind        TEXT NOT NULL CHECK (kind IN ('abono','folga','atestado','ferias','feriado')),
  note        TEXT,
  created_by  BIGINT REFERENCES users(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, day)
);

-- Pedido do funcionario para incluir marcacao esquecida
CREATE TABLE time_requests (
  id          BIGSERIAL PRIMARY KEY,
  company_id  BIGINT NOT NULL REFERENCES companies(id),
  user_id     BIGINT NOT NULL REFERENCES users(id),
  at          TIMESTAMPTZ NOT NULL,
  reason      TEXT NOT NULL,
  status      TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','cancelled')),
  decided_by  BIGINT REFERENCES users(id),
  decided_at  TIMESTAMPTZ,
  answer      TEXT,
  entry_id    BIGINT REFERENCES time_entries(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX time_requests_company_idx ON time_requests(company_id, status);
