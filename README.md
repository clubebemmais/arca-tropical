# ARCA TROPICAL SISTEMAS PRO

Plataforma SaaS multiempresa de gestão comercial para lojas físicas, com venda direta por assinatura, revenda (inclusive White Label) e administração central.

- **Painel Master** – empresas, usuários, planos, cupons, assinaturas, pagamentos, revendedores, comissões, saques, relatórios, Central de Backup, configurações, auditoria e suporte.
- **Painel do Cliente** – dashboard, PDV com fila offline, produtos (Excel), estoque, vendas, clientes, fornecedores, compras, financeiro/DRE, relatórios (Excel/PDF), funcionários com permissões, assinatura.
- **Painel do Revendedor** – dashboard, clientes, link de indicação, propostas, assinaturas, comissões, saques, materiais, ranking e marca própria.
- **PWA** – instalável no Android e iPhone sem loja de aplicativos.

## Tecnologia

Node.js 20+ (Express 5) · PostgreSQL 14+ · frontend sem etapa de build (HTML/CSS/JS) · bcrypt · TOTP (2FA) · AES-256-GCM para segredos e backups.

## Instalação rápida (desenvolvimento)

```bash
npm install
cp .env.example .env          # preencha DATABASE_URL, APP_ENCRYPTION_KEY, ADMIN_INITIAL_PASSWORD
createdb arca
npm start                     # aplica migrações, cria o administrador e sobe em http://localhost:3000
```

No primeiro acesso com `danilo.cneves89@gmail.com` e a senha de `ADMIN_INITIAL_PASSWORD`, o sistema exige **troca de senha** e **ativação do 2FA**. Depois disso, remova `ADMIN_INITIAL_PASSWORD` do `.env`.

## Testes automatizados

```bash
createdb arca_test
TEST_DATABASE_URL=postgres://usuario@localhost:5432/arca_test npm test
```

17 testes de ponta a ponta cobrem: login, bloqueio por tentativas, 2FA, recuperação de senha, planos, isolamento entre empresas, limites de plano, PDV (troco, idempotência, concorrência, estoque, cancelamento, caixa), permissões e autorização de supervisor, credário, compras, DRE, importação Excel, ciclo de assinatura (atraso → suspensão somente leitura → reativação), bloqueio/cancelamento sem perda de dados, comissões/saques/estornos, backup (verificação, adulteração, restauração por empresa), contratação pública e webhook assinado.

## Estrutura

```
migrations/        SQL versionado (schema completo, índices, restrições, dados iniciais)
scripts/           migrate, provision-admin, backup, restore
src/app.js         Express, segurança (Helmet/CSP, rate limit), rotas
src/routes/        auth, public, master, store (loja), reseller
src/services/      billing (assinaturas/comissões), backup, scheduler
src/middleware/    sessão, perfis, contexto da empresa, permissões, módulos, modo somente leitura
public/            PWA (index.html, js/, css/, sw.js, manifest)
test/              testes automatizados (node:test)
docs/              API, manuais, backup/restauração, publicação, relatório da etapa
```

## Documentação

- [Publicação no servidor](docs/PUBLICACAO.md)
- [Backup e restauração](docs/BACKUP_E_RESTAURACAO.md)
- [API](docs/API.md)
- [Manual do administrador](docs/MANUAL_ADMINISTRADOR.md) · [Manual do cliente](docs/MANUAL_CLIENTE.md) · [Manual do revendedor](docs/MANUAL_REVENDEDOR.md)
- [Relatório da Etapa 1: o que funciona, testes e pendências](docs/ETAPA_1_RELATORIO.md)
