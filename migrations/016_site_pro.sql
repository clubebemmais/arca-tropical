-- Site: blog, depoimentos reais de clientes e aviso de status do sistema.

CREATE TABLE IF NOT EXISTS blog_posts (
  id           BIGSERIAL PRIMARY KEY,
  slug         TEXT NOT NULL UNIQUE,
  title        TEXT NOT NULL,
  summary      TEXT NOT NULL,
  body         TEXT NOT NULL,
  category     TEXT NOT NULL DEFAULT 'Gestão',
  published    BOOLEAN NOT NULL DEFAULT true,
  published_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by   BIGINT REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS testimonials (
  id          BIGSERIAL PRIMARY KEY,
  company_id  BIGINT REFERENCES companies(id),
  user_id     BIGINT REFERENCES users(id),
  author      TEXT NOT NULL,
  role        TEXT,
  store       TEXT NOT NULL,
  city        TEXT,
  segment     TEXT,
  body        TEXT NOT NULL,
  rating      INT NOT NULL DEFAULT 5 CHECK (rating BETWEEN 1 AND 5),
  consent     BOOLEAN NOT NULL DEFAULT false,
  status      TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','hidden')),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  approved_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS testimonials_status_idx ON testimonials(status, approved_at DESC);

INSERT INTO system_settings (key, value) VALUES ('status_notice', '{"active":false,"level":"info","message":"","until":null}')
ON CONFLICT (key) DO NOTHING;

-- Artigos iniciais do blog (conteudo proprio, editavel no painel)
INSERT INTO blog_posts (slug, title, summary, category, body)
SELECT * FROM (VALUES
('como-calcular-o-lucro-real-da-loja', 'Como calcular o lucro real da sua loja', 'Vender muito não é o mesmo que lucrar. Veja a conta simples que mostra quanto sobra de verdade no fim do mês.', 'Financeiro',
$a$Muita loja vende bem e mesmo assim termina o mês sem dinheiro no caixa. Quase sempre o motivo é o mesmo: olhar só para o faturamento e esquecer o que sai junto com cada venda.

## A conta em três passos

- **Faturamento**: tudo o que entrou com as vendas do mês.
- **Lucro bruto**: faturamento menos o custo dos produtos vendidos (quanto você pagou ao fornecedor por aquilo que saiu).
- **Resultado**: lucro bruto menos as despesas do mês: aluguel, salários, energia, internet, sistema, contador e as taxas da maquininha.

Se o resultado é positivo, a loja deu lucro. Se é negativo, a loja pagou para trabalhar.

## Onde o lucro some sem você perceber

- **Taxas de cartão**: 2% a 5% por venda parecem pouco, mas no mês viram um aluguel.
- **Desconto no balcão**: o desconto sai direto do lucro, não do faturamento.
- **Perdas de estoque**: produto vencido, quebrado ou que sumiu é custo sem venda.
- **Retiradas do dono** misturadas com o caixa da loja.

## Como o sistema ajuda

Quando cada venda registra o custo do produto e as taxas da maquininha estão configuradas, o lucro aparece pronto no dashboard e na DRE, sem planilha. Lance também as despesas fixas em Contas a pagar: assim o resultado do mês sai real.

Comece pelo básico: cadastre o custo dos 20 produtos que mais vendem. Só isso já muda a sua visão do negócio.$a$),
('5-erros-de-controle-de-estoque', '5 erros de controle de estoque que fazem a loja perder dinheiro', 'Estoque parado é dinheiro parado. Veja os erros mais comuns e como evitar cada um.', 'Estoque',
$a$O estoque costuma ser o maior investimento de uma loja física. Quando ele é mal controlado, o dinheiro fica preso na prateleira ou some sem explicação.

## 1. Não ter estoque mínimo

Sem um número mínimo para cada produto, você só percebe que acabou quando o cliente pede. Defina o mínimo dos itens que mais vendem e acompanhe o aviso de estoque baixo.

## 2. Dar entrada sem conferir a nota

Lançar a compra "de cabeça" gera diferença entre o sistema e a prateleira. Importar o XML da nota do fornecedor evita erro de digitação e já atualiza o custo.

## 3. Nunca fazer inventário

Faça contagens pequenas e frequentes: uma categoria por semana. É mais fácil do que fechar a loja um dia inteiro e mostra rápido onde estão as perdas.

## 4. Ignorar a validade

Produto vencido é prejuízo certo. Controle lotes e validade e faça promoção do que vence em breve antes que seja tarde.

## 5. Comprar sem olhar o giro

Antes de repor, veja quanto aquele produto vendeu nos últimos 30 dias. Produto parado há meses não precisa de reposição: precisa de promoção.

Com o estoque em dia, as compras ficam mais certeiras e sobra caixa para o que realmente vende.$a$),
('fiado-sem-prejuizo', 'Fiado sem prejuízo: como vender no crediário com segurança', 'O fiado fideliza o cliente, mas pode virar dor de cabeça. Algumas regras simples resolvem a maior parte dos problemas.', 'Vendas',
$a$Vender no fiado (crediário próprio) é tradição em muitos bairros e ajuda a fidelizar o cliente. O problema aparece quando ninguém sabe ao certo quem deve, quanto e desde quando.

## Regras que funcionam

- **Cadastro completo**: nome, CPF e WhatsApp de quem compra no fiado.
- **Limite por cliente**: defina um valor máximo e não ultrapasse.
- **Vencimento combinado**: toda compra no fiado precisa de data para pagar.
- **Comprovante**: entregue o comprovante da compra com as parcelas.

## Cobrança sem constrangimento

Um lembrete educado pelo WhatsApp, alguns dias antes do vencimento, resolve a maioria dos atrasos. Mensagens prontas ajudam a manter o tom cordial e economizam tempo.

## Acompanhe o total em aberto

Olhe toda semana quanto está na rua e quais clientes estão atrasados. Se o valor em aberto cresce mais rápido que as vendas, é hora de apertar o limite.

Com controle, o fiado deixa de ser risco e vira uma vantagem da sua loja sobre os concorrentes maiores.$a$),
('como-precificar-produtos', 'Como precificar produtos: margem, markup e preço de venda', 'Entenda a diferença entre margem e markup e chegue a um preço que paga as contas e deixa lucro.', 'Financeiro',
$a$Colocar preço "olhando o vizinho" é arriscado: a sua loja tem custos diferentes. A formação de preço começa pelo custo do produto e pelas despesas da loja.

## Markup e margem não são a mesma coisa

- **Markup** é quanto você soma sobre o custo. Produto que custa R$ 10 com markup de 50% sai por R$ 15.
- **Margem** é quanto do preço de venda sobra depois do custo. No mesmo exemplo, a margem é R$ 5 de R$ 15, ou seja, 33%.

Confundir os dois é um dos erros mais comuns: quem quer 50% de margem precisa de 100% de markup.

## Considere as despesas e as taxas

O preço precisa cobrir, além do custo do produto, uma parte das despesas fixas da loja, os impostos e as taxas do cartão. Uma forma simples: some esses percentuais e garanta que a margem do produto seja maior que essa soma.

## Revise com frequência

Quando o fornecedor aumenta o custo, o preço precisa acompanhar. Um sistema que mostra a margem de cada produto e alerta quando ela fica baixa evita vender no prejuízo sem perceber.

Preço bem formado é o que permite dar promoções com segurança: você sabe até onde pode ir.$a$)
) v(slug, title, summary, category, body)
WHERE NOT EXISTS (SELECT 1 FROM blog_posts);
