# Documentação da API – ARCA TROPICAL SISTEMAS PRO

Base: `/api`. Corpo e respostas em JSON (exceto importação/exportação Excel e download de backup).

**Autenticação:** cookie HttpOnly `arca_session` (navegador) ou header `Authorization: Bearer <token>` (integrações). Sessões expiram em `SESSION_HOURS` e podem ser revogadas.

**Erros:** `{ "error": "mensagem", "details": ... }`. Códigos: 400 dados inválidos · 401 não autenticado/2FA pendente · 402 assinatura em modo somente leitura · 403 sem permissão, limite ou módulo do plano (`details.code`: PLAN_LIMIT, PLAN_MODULE, AUTH_REQUIRED, PASSWORD_CHANGE_REQUIRED, MFA_SETUP_REQUIRED) · 404 não encontrado (inclui recursos de outra empresa) · 409 conflito · 429 limite de tentativas.

**Autorização de supervisor:** operações de desconto, cancelamento, devolução e sangria aceitam `authorization: { email, password }` de um usuário da mesma empresa com a permissão exigida.

**Webhook de pagamento:** `POST /api/webhooks/payments` com header `X-Signature` = HMAC-SHA256 do corpo bruto usando `PAYMENT_WEBHOOK_SECRET`. Corpo: `{ payment_id, status: confirmed|refunded|fraud, gateway_ref, method }`.

`GET /api/health` – verificação de disponibilidade (monitoramento).


## Autenticação

| Método | Rota | Descrição |
|---|---|---|
| POST | `/api/auth/login` | Login por e-mail e senha. Retorna token (também em cookie HttpOnly) e `mfa_required`. |
| POST | `/api/auth/mfa` | Conclui o login com o código TOTP de 6 dígitos. |
| POST | `/api/auth/logout` | Encerra a sessão atual. |
| GET | `/api/auth/me` | Usuário logado, empresa/assinatura ou revendedor. |
| POST | `/api/auth/change-password` | Troca de senha (obrigatória no 1º acesso). Revoga as demais sessões. |
| POST | `/api/auth/forgot-password` | Envia link de redefinição (válido 1h). Resposta idêntica para e-mail inexistente. |
| POST | `/api/auth/reset-password` | Redefine a senha com o token de uso único. |
| POST | `/api/auth/2fa/setup` | Gera segredo TOTP e URL otpauth (QR Code). |
| POST | `/api/auth/2fa/enable` | Ativa o 2FA após validar um código. |
| POST | `/api/auth/2fa/disable` | Desativa o 2FA (não permitido para administradores). |
| GET | `/api/auth/sessions` | Sessões ativas do próprio usuário. |
| DELETE | `/api/auth/sessions/:id` | Revoga uma sessão própria. |

## Público

| Método | Rota | Descrição |
|---|---|---|
| GET | `/api/public/plans` | Planos ativos para a página pública. |
| GET | `/api/public/brand` | Marca a exibir (White Label por domínio `host` ou código `ref`). |
| POST | `/api/public/signup` | Contratação pela página pública (teste grátis, cupom, indicação, aceite LGPD). |
| POST | `/api/public/contact` | Formulário de contato/suporte. |

## Painel Master (perfil admin, 2FA obrigatório)

| Método | Rota | Descrição |
|---|---|---|
| GET | `/api/master/dashboard` | Indicadores e séries dos gráficos. Query: `from`, `to`. |
| GET | `/api/master/companies` | Lista de empresas. Query: `status`, `q`, `reseller_id`. |
| GET | `/api/master/companies/:id` | Ficha completa: assinaturas, pagamentos, usuários e histórico. |
| POST | `/api/master/companies` | Cadastro completo (empresa, responsável, acesso, assinatura). Gera 1ª cobrança. |
| PUT | `/api/master/companies/:id` | Edição do cadastro e do revendedor responsável. |
| POST | `/api/master/companies/:id/status` | `action`: activate, suspend, block, cancel. Nunca apaga dados. |
| POST | `/api/master/companies/:id/renew` | Gera a cobrança do próximo período; `paid: true` já confirma. |
| POST | `/api/master/companies/:id/subscriptions` | Nova assinatura para empresa cancelada/encerrada. |
| PUT | `/api/master/companies/:id/plan` | Troca de plano (valida limites em uso). |
| GET | `/api/master/companies/:id/export` | Exportação JSON completa dos dados da empresa. |
| POST | `/api/master/companies/:id/anonymize` | Exclusão conforme retenção (anonimiza dados pessoais). `confirm: "EXCLUIR"`. |
| GET | `/api/master/users` | Central de usuários. Query: `role`, `q`, `company_id`. |
| POST | `/api/master/users` | Cria administrador (senha temporária). |
| POST | `/api/master/users/:id/status` | active, suspended, blocked, deleted (exclusão controlada). Revoga sessões. |
| POST | `/api/master/users/:id/reset-password` | Gera senha temporária. |
| GET | `/api/master/users/:id/sessions` | Sessões/dispositivos do usuário. |
| DELETE | `/api/master/sessions/:sid` | Revoga uma sessão de qualquer usuário. |
| GET | `/api/master/access-logs` | Histórico de acessos (sucesso/falha, IP, motivo). |
| GET | `/api/master/plans` | Planos com contagem de assinaturas. |
| POST | `/api/master/plans` | Cria plano (preço, taxa de implantação, teste grátis, limites, módulos). |
| PUT | `/api/master/plans/:id` | Edita plano. |
| DELETE | `/api/master/plans/:id` | Exclui plano sem assinaturas vinculadas. |
| GET | `/api/master/coupons` | Cupons. |
| POST | `/api/master/coupons` | Cria cupom (% e/ou R$, validade, limite de usos). |
| POST | `/api/master/coupons/:id/toggle` | Ativa/desativa cupom. |
| GET | `/api/master/subscriptions` | Assinaturas. Query: `status`. |
| GET | `/api/master/payments` | Cobranças. Query: `status`. |
| POST | `/api/master/payments/:id/confirm` | Confirma pagamento: ativa/renova assinatura e gera comissões. Idempotente. |
| POST | `/api/master/payments/:id/reverse` | `reason`: refund ou fraud. Reverte comissões. |
| GET | `/api/master/resellers` | Revendedores com clientes e comissão em aberto. |
| POST | `/api/master/resellers` | Cadastra revendedor + login (código e link exclusivos). |
| PUT | `/api/master/resellers/:id` | Edita revendedor. |
| POST | `/api/master/resellers/:id/status` | active, suspended, cancelled. |
| PUT | `/api/master/resellers/:id/brand` | White Label: nome, logo, cores, domínio. |
| GET | `/api/master/commission-rules` | Regra de comissão vigente. |
| PUT | `/api/master/commission-rules` | Nova regra (vale para novos pagamentos). |
| GET | `/api/master/commissions` | Comissões. Query: `status`. |
| GET | `/api/master/withdrawals` | Saques solicitados. |
| POST | `/api/master/withdrawals/:id/decide` | `decision`: approve, paid, reject. |
| GET | `/api/master/audit` | Trilha de auditoria. Query: `action` (prefixo), `company_id`. |
| GET | `/api/master/settings` | Configurações. |
| PUT | `/api/master/settings/:key` | `subscription` (tolerância, avisos, retenção) ou `backup_retention`. |
| GET | `/api/master/notifications` | Contatos e alertas da plataforma. |
| POST | `/api/master/notifications/:id/read` | Marca como lida. |
| POST | `/api/master/jobs/daily` | Executa agora a rotina diária (vencimentos, suspensões, liberação de comissões). |
| GET | `/api/master/backups` | Dashboard e histórico da Central de Backup. |
| POST | `/api/master/backups` | `kind`: manual (completo) ou company (`company_id`). |
| POST | `/api/master/backups/:id/verify` | Verifica integridade (hash, descriptografia, leitura). |
| GET | `/api/master/backups/:id/download` | Download de backup verificado. |
| POST | `/api/master/backups/:id/restore-company` | Restaura uma empresa. `confirm: "RESTAURAR"`; cria backup de segurança antes. |

## Painel do Cliente (usuários da empresa; escrita bloqueada se a assinatura não estiver ativa)

| Método | Rota | Descrição |
|---|---|---|
| GET | `/api/store/dashboard` | Indicadores da loja (financeiro só com permissão). |
| GET | `/api/store/branches` | Lojas/filiais. |
| POST | `/api/store/branches` | Nova filial (limite do plano). |
| GET | `/api/store/categories` | Categorias. |
| POST | `/api/store/categories` | Cria categoria. |
| GET | `/api/store/brands` | Marcas. |
| POST | `/api/store/brands` | Cria marca. |
| GET | `/api/store/products` | Produtos com estoque e margem. Query: `q`, `barcode`, `low`, `inactive`. |
| GET | `/api/store/products/:id` | Produto com estoque por loja. |
| POST | `/api/store/products` | Cria produto (opcional `initial_stock`). |
| PUT | `/api/store/products/:id` | Edita produto. |
| DELETE | `/api/store/products/:id` | Desativa (histórico preservado). |
| GET | `/api/store/products-export.xlsx` | Exporta produtos para Excel (modelo de importação). |
| POST | `/api/store/products-import` | Importa .xlsx (corpo binário). Atualiza por SKU/código de barras. |
| GET | `/api/store/stock` | Posição por produto e loja. |
| GET | `/api/store/stock/movements` | Histórico de movimentações. |
| POST | `/api/store/stock/movements` | `kind`: in, out, adjust, inventory (lote, validade, custo). |
| POST | `/api/store/stock/transfer` | Transferência entre lojas. |
| GET | `/api/store/stock/stale` | Produtos parados. Query: `days`. |
| GET | `/api/store/stock/expiring` | Lotes que vencem em 30 dias. |
| GET | `/api/store/cash/current` | Caixa aberto e dinheiro esperado. |
| POST | `/api/store/cash/open` | Abertura de caixa. |
| POST | `/api/store/cash/:id/movement` | Sangria (`withdrawal`, exige autorização) ou suprimento (`supply`). |
| POST | `/api/store/cash/:id/close` | Fechamento com diferença apurada. |
| GET | `/api/store/cash/history` | Histórico de caixas. |
| POST | `/api/store/sales` | Venda do PDV. `client_uuid` garante idempotência (fila offline). Preços sempre do servidor. |
| GET | `/api/store/sales` | Vendas. Query: `from`, `to`, `status`. |
| GET | `/api/store/sales/:id` | Venda/comprovante. |
| POST | `/api/store/sales/:id/cancel` | Cancela (estorna estoque, caixa, financeiro, credário). Exige permissão ou `authorization`. |
| POST | `/api/store/sales/:id/return` | Devolução (mesmas regras). |
| GET | `/api/store/customers` | Clientes com saldo em aberto. |
| GET | `/api/store/customers/:id` | Ficha: compras e contas a receber. |
| POST | `/api/store/customers` | Cria cliente. |
| PUT | `/api/store/customers/:id` | Edita (limite de crédito exige permissão financeira). |
| GET | `/api/store/suppliers` | Fornecedores (módulo suppliers). |
| POST | `/api/store/suppliers` | Cria fornecedor. |
| PUT | `/api/store/suppliers/:id` | Edita fornecedor. |
| GET | `/api/store/purchases` | Compras (módulo purchases). |
| POST | `/api/store/purchases` | Cotação ou ordem de compra. |
| POST | `/api/store/purchases/:id/receive` | Entrada de mercadorias: estoque, custo e contas a pagar parceladas. |
| POST | `/api/store/purchases/:id/cancel` | Cancela compra. |
| GET | `/api/store/finance/payables` | Contas a pagar. |
| POST | `/api/store/finance/payables` | Lança conta a pagar (centro de custo). |
| POST | `/api/store/finance/payables/:id/pay` | Baixa. |
| GET | `/api/store/finance/receivables` | Contas a receber (com inadimplência). |
| POST | `/api/store/finance/receivables` | Lança conta a receber. |
| POST | `/api/store/finance/receivables/:id/receive` | Baixa. |
| GET | `/api/store/finance/transactions` | Lançamentos. |
| POST | `/api/store/finance/transactions` | Receita, despesa ou transferência manual. |
| GET | `/api/store/finance/cashflow` | Fluxo de caixa 12 meses + projeção 30 dias. |
| GET | `/api/store/finance/dre` | DRE gerencial. Query: `from`, `to`. |
| GET | `/api/store/reports/:name` | sales, products, stock, sellers, cash, customers, suppliers, finance. `format=xlsx` para Excel. |
| GET | `/api/store/staff` | Funcionários. |
| POST | `/api/store/staff` | Cria funcionário (limite do plano) com permissões. |
| PUT | `/api/store/staff/:id` | Função, permissões e status. |
| POST | `/api/store/staff/:id/reset-password` | Senha temporária. |
| GET | `/api/store/subscription` | Minha assinatura, cobranças e uso dos limites. |
| GET | `/api/store/notifications` | Avisos da empresa. |
| GET | `/api/store/export` | Exportação completa dos dados (proprietário; funciona em modo somente leitura). |

## Painel do Revendedor

| Método | Rota | Descrição |
|---|---|---|
| GET | `/api/reseller/dashboard` | Indicadores, saques e ranking. |
| GET | `/api/reseller/ranking` | Ranking do mês. |
| GET | `/api/reseller/me` | Cadastro, link de indicação e marca. |
| PUT | `/api/reseller/me` | Atualiza contato e dados de pagamento. |
| PUT | `/api/reseller/brand` | Atualiza marca White Label (se autorizado). |
| GET | `/api/reseller/plans` | Planos à venda. |
| GET | `/api/reseller/clients` | Clientes do revendedor. |
| POST | `/api/reseller/clients` | Cadastra cliente vinculado (preço de tabela). |
| GET | `/api/reseller/subscriptions` | Assinaturas dos clientes. |
| GET | `/api/reseller/payments` | Pagamentos dos clientes. |
| GET | `/api/reseller/commissions` | Comissões. |
| POST | `/api/reseller/proposals` | Gera proposta comercial com link de contratação. |
| GET | `/api/reseller/withdrawals` | Saques. |
| POST | `/api/reseller/withdrawals` | Solicita saque do saldo disponível. |
| GET | `/api/reseller/materials` | Materiais de divulgação. |
