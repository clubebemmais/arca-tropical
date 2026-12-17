# Produção na Hostinger (VPS com Docker Manager)

`hostinger-compose.yaml` é o projeto publicado no VPS (`arca-tropical`): PostgreSQL 15 (sem porta exposta), aplicativo Node.js baixado deste repositório a cada início, e Caddy com HTTPS automático para arcasistemas.online e www.

Senhas e chaves NÃO ficam aqui: são variáveis do projeto no Docker Manager (`DB_PASSWORD`, `APP_ENCRYPTION_KEY`, `BACKUP_ENCRYPTION_KEY`, `ADMIN_INITIAL_PASSWORD`).

**Atualizar o sistema:** envie as mudanças para a branch `main` e reinicie o projeto `arca-tropical` (hPanel → VPS → Docker Manager → Reiniciar). O app baixa a versão mais recente ao iniciar; as migrações do banco são aplicadas automaticamente.
