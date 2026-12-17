-- Loja de aplicativos: catalogo de integracoes e solicitacoes das lojas
CREATE TABLE IF NOT EXISTS integration_apps (
  id            BIGSERIAL PRIMARY KEY,
  slug          TEXT NOT NULL UNIQUE,
  name          TEXT NOT NULL,
  category      TEXT NOT NULL CHECK (category IN ('vendas','cadastro','financeiro')),
  tags          TEXT[] NOT NULL DEFAULT '{}',
  third_party_support BOOLEAN NOT NULL DEFAULT false,
  description   TEXT,
  website       TEXT,
  status        TEXT NOT NULL DEFAULT 'request' CHECK (status IN ('request','available','hidden')),
  sort          INT NOT NULL DEFAULT 100,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS integration_requests (
  id            BIGSERIAL PRIMARY KEY,
  company_id    BIGINT NOT NULL REFERENCES companies(id),
  app_id        BIGINT NOT NULL REFERENCES integration_apps(id),
  requested_by  BIGINT REFERENCES users(id),
  contact_name  TEXT,
  contact_phone TEXT,
  notes         TEXT,
  status        TEXT NOT NULL DEFAULT 'requested' CHECK (status IN ('requested','in_progress','active','declined','cancelled')),
  admin_notes   TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS integration_requests_open_uq
  ON integration_requests(company_id, app_id) WHERE status IN ('requested','in_progress','active');
CREATE INDEX IF NOT EXISTS integration_requests_company_idx ON integration_requests(company_id);

INSERT INTO integration_apps (slug, name, category, tags, third_party_support, description, sort) VALUES
 ('nuvemshop','Nuvem Shop','vendas',ARRAY['Loja Virtual'],true,'Conecte sua loja virtual Nuvem Shop ao estoque e às vendas do ARCA.',10),
 ('uplogos','UpLogos','cadastro',ARRAY['Logos'],true,'Criação de logotipos e identidade visual para o seu negócio.',20),
 ('magento2','Integração Magento 2','vendas',ARRAY['Ecommerce'],false,'Integre pedidos e produtos de uma loja Magento 2.',30),
 ('lojaintegrada','Loja Integrada','vendas',ARRAY['Loja Virtual'],false,'Sincronize produtos, estoque e pedidos com a Loja Integrada.',40),
 ('mercos','Mercos','vendas',ARRAY['Pedidos'],false,'Receba pedidos de representantes e clientes B2B da Mercos.',50),
 ('woocommerce','WooCommerce','vendas',ARRAY['Loja Virtual'],true,'Conecte sua loja WooCommerce (WordPress) ao ARCA.',60),
 ('rapidoo','Rapidoo','financeiro',ARRAY['Factoring'],true,'Antecipação de recebíveis para melhorar o capital de giro.',70),
 ('nexoos','Nexoos','financeiro',ARRAY['Empréstimo'],true,'Crédito para empresas com análise a partir dos dados da loja.',80),
 ('donuz','Donuz','cadastro',ARRAY['Relacionamento'],false,'Programa de fidelidade e relacionamento com clientes.',90),
 ('webstore','Webstore','vendas',ARRAY['Loja Virtual'],true,'Integre sua loja virtual Webstore ao estoque do ARCA.',100),
 ('wbuy','Wbuy','vendas',ARRAY['Loja Virtual'],true,'Sincronize produtos e pedidos com a plataforma Wbuy.',110),
 ('rdstation','RD Station CRM','cadastro',ARRAY['CRM'],true,'Envie clientes e oportunidades para o RD Station CRM.',120),
 ('soluti','Soluti','financeiro',ARRAY['Certificado Digital'],true,'Certificado digital para emissão de notas fiscais.',130),
 ('mlabs','mLabs','vendas',ARRAY['Gerenciamento de redes sociais'],false,'Gerencie as redes sociais da loja e divulgue seus produtos.',140),
 ('moovin','Moovin','vendas',ARRAY['Loja Virtual'],false,'Integre sua loja virtual Moovin ao ARCA.',150),
 ('pluggto','Pluggto','vendas',ARRAY['Hub de Integração'],true,'Hub para conectar a loja a vários marketplaces de uma vez.',160),
 ('kiskadi','Kiskadi','vendas',ARRAY['Vendas e Marketing'],true,'Campanhas de vendas e marketing com base no histórico de compras.',170),
 ('fiscali','Fiscali','financeiro',ARRAY['Soluções Tributárias'],true,'Apoio em questões tributárias e recuperação de impostos.',180),
 ('base','Base','vendas',ARRAY['E-commerce e Marketplaces'],true,'Gestão de e-commerce e marketplaces integrada ao estoque.',190),
 ('moodmade','MoodMade','cadastro',ARRAY['Gestão de negócios'],false,'Ferramentas de gestão de negócios.',200),
 ('shopee','Shopee','vendas',ARRAY['Loja Virtual'],true,'Venda na Shopee com estoque sincronizado com a loja física.',210),
 ('wesign','We Sign','cadastro',ARRAY['Assinatura eletrônica'],true,'Assinatura eletrônica de contratos e documentos.',220),
 ('d4sign','D4 Sign','cadastro',ARRAY['Assinatura eletrônica'],true,'Assinatura eletrônica de contratos com validade jurídica.',230),
 ('fidelimax','Fidelimax','cadastro',ARRAY['Relacionamento'],true,'Programa de fidelidade com pontos e recompensas.',240),
 ('lunet','Lúnet','vendas',ARRAY['Gestão de Clientes e Vendas'],false,'Gestão de clientes e acompanhamento de vendas.',250),
 ('ann','ANN Consultoria','vendas',ARRAY['Loja Virtual'],false,'Consultoria para criar e operar sua loja virtual.',260),
 ('mercadolivre','Mercado Livre','vendas',ARRAY['Loja Virtual'],true,'Anuncie no Mercado Livre com estoque sincronizado.',270),
 ('sooler','Sooler','cadastro',ARRAY['Gestão'],false,'Soluções de gestão para o dia a dia da empresa.',280)
ON CONFLICT (slug) DO NOTHING;
