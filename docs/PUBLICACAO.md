# Publicação no servidor

## Requisitos

- Servidor Linux (VPS/cloud) com 2 vCPU e 2–4 GB de RAM para começar.
- Domínio próprio apontado para o IP do servidor (registro A), ex.: `app.seudominio.com.br`.
- PostgreSQL 14+ (local ou gerenciado) e cliente `pg_dump`/`pg_restore` **da mesma versão** do servidor.
- Node.js 20+ **ou** Docker.

## Opção A – Docker (recomendada)

```bash
git clone <seu-repositorio> arca && cd arca
cp .env.example .env
# Edite .env: APP_URL, APP_ENCRYPTION_KEY, ADMIN_INITIAL_PASSWORD, BACKUP_ENCRYPTION_KEY, SMTP_*
echo "POSTGRES_PASSWORD=$(openssl rand -hex 24)" >> .env
docker compose up -d --build
docker compose logs -f app      # deve mostrar "Administrador inicial criado"
```

A aplicação fica em `127.0.0.1:3000`; publique-a pelo Nginx com SSL (abaixo).

## Opção B – Node.js + systemd

```bash
sudo apt install -y postgresql postgresql-client nginx
sudo -u postgres createuser arca -P && sudo -u postgres createdb arca -O arca
cd /opt/arca && npm ci --omit=dev && cp .env.example .env   # preencha
```

`/etc/systemd/system/arca.service`:

```ini
[Unit]
Description=ARCA TROPICAL SISTEMAS PRO
After=network.target postgresql.service

[Service]
WorkingDirectory=/opt/arca
ExecStart=/usr/bin/node src/server.js
Restart=always
User=arca
EnvironmentFile=/opt/arca/.env

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl enable --now arca
```

## Nginx + SSL (Let's Encrypt)

```nginx
server {
  server_name app.seudominio.com.br;
  client_max_body_size 12m;
  location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
  }
}
```

```bash
sudo certbot --nginx -d app.seudominio.com.br
```

Mantenha `TRUST_PROXY=true` no `.env` para que IPs e limites de tentativas funcionem corretamente atrás do Nginx. Em produção (`NODE_ENV=production`) o cookie de sessão é marcado como `Secure`.

**White Label com domínio próprio:** o revendedor aponta um CNAME para o seu servidor; adicione o domínio ao `server_name` (ou um bloco próprio) e emita o certificado com `certbot`. Cadastre o domínio em *Revendedores → Marca*.

## Primeiro acesso

1. Abra `https://app.seudominio.com.br/#/login`.
2. Entre com `danilo.cneves89@gmail.com` e a senha de `ADMIN_INITIAL_PASSWORD`.
3. Troque a senha e ative o 2FA (Google Authenticator, Microsoft Authenticator ou Authy).
4. **Remova `ADMIN_INITIAL_PASSWORD` do `.env`** e reinicie.

## Escala horizontal

- A aplicação é *stateless* (sessões no PostgreSQL): rode várias instâncias atrás de um balanceador.
- A rotina diária usa *advisory lock* e controle no banco: só uma instância executa por dia.
- Para várias instâncias, deixe `DISABLE_SCHEDULER=false` em apenas uma delas, ou em todas (o lock evita execução duplicada).
- Use PostgreSQL gerenciado com réplicas de leitura quando o volume crescer; os índices por `company_id` já estão criados.

## Monitoramento e atualizações

- Disponibilidade: monitore `GET /api/health` (UptimeRobot, Better Stack etc.).
- Logs de erro: `docker compose logs app` ou `journalctl -u arca`. Erros 500 são registrados com rota e pilha.
- Atualizações controladas: faça backup manual na Central de Backup → `git pull` → `docker compose up -d --build` (as migrações rodam automaticamente; para controlar manualmente use `AUTO_MIGRATE=false` e `npm run migrate`).
