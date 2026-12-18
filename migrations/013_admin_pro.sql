-- Painel administrativo: perfis da equipe, contatos com clientes, chamados com prazo e respostas prontas, novidades.

-- Perfil do usuario administrador (full = acesso total)
ALTER TABLE users ADD COLUMN IF NOT EXISTS admin_profile TEXT NOT NULL DEFAULT 'full';
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_admin_profile_chk;
ALTER TABLE users ADD CONSTRAINT users_admin_profile_chk CHECK (admin_profile IN ('full','support','finance','sales'));
ALTER TABLE users ADD COLUMN IF NOT EXISTS changelog_seen_at TIMESTAMPTZ;

-- Registro de contatos feitos com o cliente (saude do cliente / linha do tempo)
CREATE TABLE IF NOT EXISTS customer_contacts (
  id          BIGSERIAL PRIMARY KEY,
  company_id  BIGINT NOT NULL REFERENCES companies(id),
  user_id     BIGINT REFERENCES users(id),
  channel     TEXT NOT NULL DEFAULT 'whatsapp' CHECK (channel IN ('whatsapp','telefone','email','visita','outro')),
  outcome     TEXT,
  note        TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS customer_contacts_company_idx ON customer_contacts(company_id, created_at DESC);

-- Chamados: prazo de atendimento, primeira resposta e responsavel
ALTER TABLE support_tickets ADD COLUMN IF NOT EXISTS due_at TIMESTAMPTZ;
ALTER TABLE support_tickets ADD COLUMN IF NOT EXISTS first_response_at TIMESTAMPTZ;
ALTER TABLE support_tickets ADD COLUMN IF NOT EXISTS sla_alerted_at TIMESTAMPTZ;
ALTER TABLE support_tickets ADD COLUMN IF NOT EXISTS assigned_to BIGINT REFERENCES users(id);
UPDATE support_tickets SET due_at = created_at + CASE priority WHEN 'urgente' THEN interval '2 hours' WHEN 'alta' THEN interval '8 hours' WHEN 'baixa' THEN interval '48 hours' ELSE interval '24 hours' END
 WHERE due_at IS NULL;
UPDATE support_tickets t SET first_response_at = (SELECT min(m.created_at) FROM support_messages m WHERE m.ticket_id=t.id AND m.from_admin)
 WHERE first_response_at IS NULL;

CREATE TABLE IF NOT EXISTS support_canned (
  id          BIGSERIAL PRIMARY KEY,
  title       TEXT NOT NULL,
  body        TEXT NOT NULL,
  category    TEXT,
  uses        INT NOT NULL DEFAULT 0,
  created_by  BIGINT REFERENCES users(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
INSERT INTO support_canned (title, body, category)
SELECT * FROM (VALUES
  ('Recebemos seu chamado', 'Olá! Recebemos seu chamado e já estamos verificando. Retornamos aqui assim que tivermos a resposta.', NULL),
  ('Pedir mais detalhes', 'Olá! Para conseguirmos ajudar, pode mandar um print da tela e contar o passo a passo do que fez até aparecer o problema?', 'problema'),
  ('Resolvido – confirmar', 'Pronto, ajustamos aqui. Pode conferir se ficou tudo certo? Se precisar de algo mais, é só responder este chamado.', NULL),
  ('Dúvida de fatura', 'Olá! Sua fatura fica em Assinatura e faturas. Lá você paga por Pix ou cartão e a baixa é automática. Se preferir, a fatura pode ser parcelada.', 'financeiro')
) v(title, body, category)
WHERE NOT EXISTS (SELECT 1 FROM support_canned);

INSERT INTO system_settings (key, value) VALUES ('support_sla', '{"urgente":2,"alta":8,"normal":24,"baixa":48}')
ON CONFLICT (key) DO NOTHING;

-- Novidades do sistema (changelog) mostradas para as lojas
CREATE TABLE IF NOT EXISTS changelog (
  id             BIGSERIAL PRIMARY KEY,
  title          TEXT NOT NULL,
  body           TEXT NOT NULL,
  area           TEXT,
  suggestion_id  BIGINT REFERENCES suggestions(id),
  votes          INT NOT NULL DEFAULT 0,
  published_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by     BIGINT REFERENCES users(id)
);
CREATE UNIQUE INDEX IF NOT EXISTS changelog_suggestion_uq ON changelog(suggestion_id) WHERE suggestion_id IS NOT NULL;
