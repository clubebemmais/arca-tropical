# Backup e restauração

## Como funciona

| Tipo | Quando | Conteúdo | Retenção padrão |
|---|---|---|---|
| Diário | todo dia a partir de `BACKUP_HOUR` (padrão 3h) | banco completo (`pg_dump -Fc`) | 30 cópias |
| Semanal | domingos | banco completo | 12 cópias |
| Mensal | dia 1 | banco completo | 12 cópias |
| Manual | botão na Central de Backup ou `npm run backup:full` | banco completo | 30 cópias |
| Por empresa | botão na ficha da empresa ou Central de Backup | dados operacionais da empresa (JSON compactado) | manual |

Cada arquivo é **criptografado com AES-256-GCM** (`BACKUP_ENCRYPTION_KEY`) e só é marcado como concluído depois da **verificação de integridade**: hash SHA-256, descriptografia e leitura do conteúdo (`pg_restore --list` ou validação do JSON). Falhas geram alerta em *Suporte*.

Os arquivos de upload são referenciados por URL nesta etapa (não há armazenamento de arquivos enviados no servidor); as configurações ficam no próprio banco (`system_settings`, `plans`, `commission_rules`) e entram no backup completo.

## Armazenamento externo (obrigatório em produção)

Configure `BACKUP_OFFSITE_COMMAND` para copiar cada backup verificado para fora do servidor. Exemplo com [rclone](https://rclone.org) e um bucket privado (Backblaze B2, AWS S3, Cloudflare R2, Google Drive):

```bash
rclone config                 # crie o remoto "remoto"
BACKUP_OFFSITE_COMMAND=rclone copy {file} remoto:arca-backups
```

Guarde a `BACKUP_ENCRYPTION_KEY` também fora do servidor (gerenciador de senhas). Sem ela os backups não podem ser abertos.

## Restaurar uma empresa (pelo painel)

1. *Central de Backup* → linha do backup da empresa → **Restaurar empresa**.
2. Digite `RESTAURAR`.
3. O sistema verifica o arquivo, cria um **backup de segurança** do estado atual da empresa e substitui somente os dados operacionais dela (produtos, estoque, vendas, caixa, clientes, fornecedores, compras, financeiro). Usuários, assinatura e cobranças não são alterados.

## Restauração completa (linha de comando)

Recomendado: restaurar em um **banco novo**, conferir e só então apontar a aplicação para ele.

```bash
createdb arca_restaurado
node scripts/restore.js --file /var/backups/arca/arca-daily-AAAA-MM-DD....dump.enc \
  --target postgres://arca:SENHA@localhost:5432/arca_restaurado --confirm RESTAURAR
# confira os dados; depois troque DATABASE_URL no .env e reinicie
```

Se `--target` for omitido, o destino é o banco em uso; nesse caso o script cria antes um backup de segurança e aborta se ele falhar. A restauração roda em transação única: em caso de erro nada é alterado.

## Teste periódico de restauração

Uma vez por mês: restaure o backup mais recente em um banco temporário, rode `SELECT count(*) FROM companies, sales` e compare com produção. Registre a data do teste.
