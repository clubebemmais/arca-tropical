# Banco de dados – ARCA TROPICAL SISTEMAS PRO

`arca_tropical_banco.sql` cria o banco completo em PostgreSQL 14+:

- 36 tabelas do escopo + `commission_rules`, `password_resets`, `access_logs` e `schema_migrations`
- chaves estrangeiras, índices, restrições (CHECK/UNIQUE) e sequências
- dados iniciais: marca ARCA TROPICAL, 8 perfis, 9 permissões, planos START (R$ 49,90), PROFISSIONAL (R$ 89,90) e PREMIUM (R$ 149,90), regra de comissão (30% / 20% / 5%) e configurações (tolerância 5 dias, retenção de backups 30/12/12)
- nenhum dado de teste e nenhum usuário

## Criar

```bash
createdb arca
psql -d arca -f database/arca_tropical_banco.sql
```

Depois, ao iniciar o sistema com `ADMIN_INITIAL_PASSWORD` no `.env`, o administrador `danilo.cneves89@gmail.com` é criado (senha só como hash, troca obrigatória no 1º acesso).

Alternativa equivalente: banco vazio + `npm start` (as migrações em `migrations/` são aplicadas automaticamente).
