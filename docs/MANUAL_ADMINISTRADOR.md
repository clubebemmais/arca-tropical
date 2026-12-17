# Manual do administrador (Painel Master)

## Acesso e segurança
- Login com e-mail, senha e código do aplicativo autenticador (2FA obrigatório para administradores).
- *Configurações → Minhas sessões ativas*: encerre sessões de outros dispositivos.
- *Usuários → Histórico de acessos*: tentativas com sucesso e falha, IP e motivo. Após 5 senhas erradas a conta fica bloqueada por 15 minutos.

## Dashboard
Indicadores de clientes, assinaturas, faturamento (dia/semana/mês/ano), MRR, ARR, comissões, inadimplência, cancelamento e crescimento, com gráficos e filtro de período.

## Empresas e clientes
- **Novo cliente**: dados da empresa, responsável, acesso (senha própria ou temporária com convite), assinatura (plano, periodicidade, valor, desconto, cupom, forma de pagamento, revendedor, teste grátis).
- Na ficha: **Editar**, **Ativar**, **Suspender** (somente leitura), **Bloquear acesso** (derruba sessões), **Renovar**, **Cancelar** (dados preservados), **Exportar dados**, **Backup da empresa**, **Excluir (retenção)** – só para canceladas após o prazo de retenção; anonimiza dados pessoais e mantém registros fiscais.
- Abas: pagamentos (confirmar), usuários (redefinir senha) e histórico (auditoria).

## Planos e cupons
Crie, edite e desative planos (preço, implantação, teste grátis, limites de lojas/usuários e módulos). Exclusão só sem assinaturas. Os limites são aplicados automaticamente nas lojas.

## Assinaturas e pagamentos
- Regras automáticas diárias: aviso antes do vencimento → em atraso (gera nova cobrança) → suspensão após a tolerância (padrão 5 dias) em **modo somente leitura**. Nada é apagado.
- **Confirmar pagamento** ativa/renova a assinatura e gera as comissões. **Estornar/Fraude** reverte comissões.
- *Executar rotina diária* processa as regras na hora.

## Revendedores, comissões e saques
- Cadastre revendedores (código e link exclusivos, chave Pix, indicação por outro revendedor, White Label).
- *Comissões → Editar regras*: % primeira venda, % recorrente, % indicação, valor fixo, prazo de liberação e saque mínimo.
- *Saques*: aprovar → marcar como pago (após transferir) ou recusar.

## Central de Backup
Veja [BACKUP_E_RESTAURACAO.md](BACKUP_E_RESTAURACAO.md).

## Configurações e auditoria
Tolerância, avisos, retenção após cancelamento e retenção de backups. *Auditoria* lista todas as operações administrativas, financeiras e comerciais com usuário, data e IP.
