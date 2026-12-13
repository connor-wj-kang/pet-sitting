# Single-Server Self-Hosted Production Convex Deployment (PostgreSQL + Caddy)

This directory contains the single-server **production** deployment setup for a self-hosted [Convex](https://docs.convex.dev/self-hosting) backend (`prod`) backed by **PostgreSQL 17** and **Caddy** automatic HTTPS reverse proxy, sized for a **2 vCPU / 2 GiB RAM** VPS.

> Why production-only on the VPS?
> Running multiple Convex backends (`test` + `staging` + `prod`) alongside PostgreSQL on a single 2 GiB RAM machine leaves almost no OS memory headroom and risks OOMKills. Instead, this repository follows Convex's [self-hosting](https://github.com/convex/convex-backend/blob/main/self-hosted/README.md) and [local OSS backend testing](https://docs.convex.dev/testing/convex-backend) patterns:
>
> - **Unit tests**: in-memory `convex-test` (`npm run test`)
> - **Local development**: Convex CLI anonymous local deployment (`npm run dev`, persistent SQLite in `.convex/local/default/`, default ports `3210`/`3211`)
> - **Test environment**: isolated ephemeral Convex CLI anonymous local backend (`scripts/test-local-backend.ts`, ports `3220`/`3221`, via `npm run test:backend:integration` and GitHub Actions CI — replacing a remote `test` instance, with no `staging` environment)
> - **Production (`prod`)**: dedicated single-server PostgreSQL 17 + Caddy + Convex backend on the VPS
>
> Note: [Working with Multiple Deployments](https://docs.convex.dev/production/multiple-deployments) describes Convex Cloud's built-in multi-deployment flags (`--deployment`, `--prod`, `--preview-name`). On self-hosted Convex, the CLI rejects those flags and targets deployments via `CONVEX_SELF_HOSTED_URL` and `CONVEX_SELF_HOSTED_ADMIN_KEY` (or `--env-file`).

## Architecture Overview

| Component                                   | Compose Project     | `INSTANCE_NAME`    | Postgres DB & Role                 | Localhost Ports (API / Site / Dashboard) | Example Domains                    | `REDACT_LOGS_TO_CLIENT` |
| :------------------------------------------ | :------------------ | :----------------- | :--------------------------------- | :--------------------------------------- | :--------------------------------- | :---------------------- |
| **infra** (`postgres`, `caddy`)             | `pet-sitting-infra` | —                  | superuser `postgres`               | none publicly (Caddy `80`/`443` only)    | —                                  | —                       |
| **prod** (`backend`, on-demand `dashboard`) | `pet-sitting-prod`  | `pet-sitting-prod` | `pet_sitting_prod` / `convex_prod` | `3210` / `3211` / `6791`                 | `api.*` / `site.*` / `dashboard.*` | `true`                  |

Key isolation guarantees:

- **Independent lifecycle**: Shared infra (`deploy/infra/`) and the production Convex stack (`deploy/convex/`) run as separate Compose projects. Restarting or upgrading Convex never restarts Postgres or Caddy.
- **Least-privilege database role**: `01-init-databases.sh` creates a dedicated non-superuser role (`convex_prod`) and database (`pet_sitting_prod`) with `OWNER` + Postgres 17 `public` schema grants, and revokes `PUBLIC` access.
- **Persistent storage**: Even with PostgreSQL, Convex stores files, modules, and search indexes under `/convex/data` when S3 is not configured (`pet-sitting-prod_convex_data` named volume).
- **Network security**: Only Caddy exposes ports `80` and `443` publicly. Postgres has no host port exposure, Convex API/Site/Dashboard host ports bind strictly to `127.0.0.1`, and the public dashboard subdomain (`dashboard.*`) is protected by Caddy HTTP Basic Auth (with `X-Robots-Tag: noindex, nofollow` and `Authorization` stripped upstream) in front of Convex Admin Key login.

### Resource Allocation (2 vCPU / 2 GiB RAM / 40 GiB Disk / 2 Mbit/s)

Default resource limits in `deploy/infra/.env.example` and `deploy/convex/.env.prod.example` are tuned for a **2 vCPU / 2 GiB RAM** VPS running **production only**:

| Service                 | CPU Limit | `cpu_shares`     | Memory Limit | `oom_score_adj`       | Default State                         |
| :---------------------- | :-------- | :--------------- | :----------- | :-------------------- | :------------------------------------ |
| `postgres`              | `0.75`    | `768`            | `448M`       | `-700` (protected)    | Always on                             |
| `convex-backend-prod`   | `1.50`    | `1024` (highest) | `1024M`      | `-500` (protected)    | Always on                             |
| `caddy`                 | `0.25`    | `256`            | `96M`        | `-400` (protected)    | Always on                             |
| `convex-dashboard-prod` | `0.25`    | `128`            | `384M`       | `600` (evicted first) | **On-demand** (`--profile dashboard`) |

- **Memory headroom**: The 3 always-on containers cap at `1568M` total (leaving ~400–480 MiB of physical RAM for the Linux kernel, Docker daemon, and OS page cache before touching swap). With `dashboard` off by default, production gets a full `1024M` with zero contention from non-prod backends. Keeping `dashboard` running continuously raises combined caps to `1952M`, so make sure the 2 GiB swapfile below is configured (or stop `dashboard` when finished).
- **Disk & bandwidth guardrails**: All containers rotate Docker `json-file` logs (`10m × 3` max), `DOCUMENT_RETENTION_DELAY` is set to 24h (`86400`), and Caddy enables `encode zstd gzip` to conserve the 2 Mbit/s bandwidth and 100 GB monthly traffic cap.

---

## 1. Server Prerequisites & DNS

1. Install Docker Engine + Docker Compose v2 on your server.
2. **(Strongly recommended on 2 GiB RAM)** Configure a 2 GiB swapfile with low swappiness as an OOM safety cushion:
   ```bash
   sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile
   sudo mkswap /swapfile && sudo swapon /swapfile
   echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
   sudo sysctl -w vm.swappiness=10
   echo 'vm.swappiness=10' | sudo tee -a /etc/sysctl.d/99-swappiness.conf
   ```
3. Open only SSH (`22`) and Caddy (`80/tcp`, `443/tcp`, `443/udp`) in your firewall / cloud security group. Do **not** expose `5432`, `3210`, `3211`, or `6791`.
4. Point 3 DNS `A` (and optionally `AAAA`) records to your server IP:
   - `api.homepet.cn`
   - `site.homepet.cn`
   - `dashboard.homepet.cn`

---

## 2. Start PostgreSQL 17 & Caddy

```bash
cp deploy/infra/.env.example deploy/infra/.env
```

Generate strong hex passwords (using hex avoids URL-encoding issues in `POSTGRES_URL`) plus a Caddy bcrypt password hash for the public dashboard Basic Auth gate, and fill in `deploy/infra/.env` with your real domains and ACME email:

```bash
openssl rand -hex 24  # run 2 times: POSTGRES_PASSWORD and POSTGRES_PASSWORD_PROD
docker run --rm caddy:2-alpine caddy hash-password --plaintext 'REPLACE_WITH_STRONG_PASSWORD'
```

Wrap the generated bcrypt hash in **single quotes** inside `deploy/infra/.env` (`DASHBOARD_AUTH_HASH='$2a$14$...'`) so Docker Compose passes every `$` literally instead of interpolating `$2a`/`$14` (do **not** double `$` to `$$` inside single quotes).

Start the infra stack:

```bash
docker compose -p pet-sitting-infra -f deploy/infra/docker-compose.yml --env-file deploy/infra/.env up -d
```

Verify Postgres initialized the production database and role:

```bash
docker exec pet-sitting-postgres psql -U postgres -c "\l" -c "\du"
```

---

## 3. Start the Production Convex Stack

Copy the production template and fill in real domains, the matching `POSTGRES_PASSWORD_PROD` from `deploy/infra/.env`, and a unique 64-character hex `INSTANCE_SECRET` (`openssl rand -hex 32`):

```bash
cp deploy/convex/.env.prod.example deploy/convex/.env.prod
```

Important PostgreSQL rules enforced by Convex:

- `INSTANCE_NAME` maps `-` to `_` as the database name (`pet-sitting-prod` -> `pet_sitting_prod`).
- `POSTGRES_URL` must **not** include a database name or query parameters (use `postgresql://convex_prod:<pass>@postgres:5432`, never `/pet_sitting_prod?sslmode=disable`).
- Keep `DO_NOT_REQUIRE_SSL=true` for same-server Docker internal network connections to Postgres without TLS.
- Presence-based flags in `convex-backend`'s container entrypoint (`REDACT_LOGS_TO_CLIENT`, `DISABLE_BEACON`, `DO_NOT_REQUIRE_SSL`) treat **any non-empty value** (including `false`) as enabled; leave them unset/commented out in `.env.prod` when disabling them.

Start production:

```bash
docker compose -p pet-sitting-prod -f deploy/convex/docker-compose.yml --env-file deploy/convex/.env.prod up -d
```

Check backend logs to confirm PostgreSQL connection (`Connected to Postgres`) and health:

```bash
docker logs convex-backend-prod --tail 50
curl -fsS https://api.homepet.cn/version
```

---

## 4. Generate the Production Admin Key

```bash
docker exec convex-backend-prod ./generate_admin_key.sh
```

Store this securely. Never commit the Admin Key or `INSTANCE_SECRET` to git.

---

## 5. Deploy Convex Functions (GitHub Actions CD & Local CLI)

### Option A: GitHub Actions CD (Recommended)

1. In GitHub repository **Settings -> Environments**, create the `production` environment, restrict **Deployment branches and tags** to `main` (and optionally enable **Required reviewers** if you want a manual approval click before deploying), and configure:
   - **Variable** (or Secret) `CONVEX_SELF_HOSTED_URL`: e.g. `https://api.homepet.cn`
   - **Secret** `CONVEX_SELF_HOSTED_ADMIN_KEY`: the production Admin Key generated above
2. In **Settings -> Rules -> Rulesets**, protect `main` by requiring pull requests and the `ci-gate` status check from `CI` before merging.

Merging a PR (pushing) to `main` with backend changes (`apps/backend/convex/**` excluding test/AI files, `apps/backend/convex.json`, `apps/backend/package.json`, `apps/backend/tsconfig.json`, root `package.json`, `package-lock.json`, or `.github/workflows/deploy-backend.yml`) automatically deploys to `production` and runs read-only smoke tests. You can also trigger a manual deploy anytime via **Actions -> Deploy Self-Hosted Convex (Production) -> Run workflow**.

### Option B: Local CLI Deploy

Create a gitignored `apps/backend/.env.production` with `CONVEX_SELF_HOSTED_URL` and `CONVEX_SELF_HOSTED_ADMIN_KEY`, then run from the monorepo root (or `npm run deploy:prod` inside `apps/backend`):

```bash
npm run deploy:backend:prod
```

### Setting Convex Runtime Environment Variables (`convex env set`)

On self-hosted Convex, `convex env` rejects `--prod` and `--deployment`, but it **does** accept `--env-file` (even though it is hidden from `--help`). Prefer `--env-file` over exporting credentials into your current shell session so you do not accidentally target production in a later command:

```bash
npx convex env --env-file .env.production set MY_API_KEY "value"
```

---

## 6. Accessing the Dashboard Safely (Public HTTPS / Local / SSH)

To keep idle RAM low and conserve the 2 Mbit/s server bandwidth, the `dashboard` container is gated behind Compose profile `dashboard` and does **not** start by default.

### Option A: Public HTTPS Subdomain via Caddy (`https://dashboard.homepet.cn`)

Caddy proxies `{$PROD_DASHBOARD_DOMAIN}` to `convex-dashboard-prod:6791` over the internal `pet_sitting_edge` Docker network, guarded by HTTP Basic Auth (`DASHBOARD_AUTH_USER` / `DASHBOARD_AUTH_HASH`), `X-Robots-Tag: noindex, nofollow`, and upstream `Authorization` header stripping.

```bash
# On the server: start prod dashboard (persists across reboots until stopped)
docker compose -p pet-sitting-prod -f deploy/convex/docker-compose.yml --env-file deploy/convex/.env.prod --profile dashboard up -d dashboard
```

Then open `https://dashboard.homepet.cn`, enter your Caddy Basic Auth username/password, and log in with your production Convex Admin Key.

> Security & RAM notes:
>
> - **Never** set `NEXT_PUBLIC_ADMIN_KEY` or `NEXT_PUBLIC_SKIP_LOGIN` in `deploy/convex/.env.prod` so the dashboard always requires the Convex Admin Key in addition to Caddy Basic Auth.
> - To reclaim ~384 MiB RAM and take the public dashboard offline when not in use (Caddy will return `502` after Basic Auth until started again):
>   ```bash
>   docker compose -p pet-sitting-prod -f deploy/convex/docker-compose.yml --env-file deploy/convex/.env.prod --profile dashboard stop dashboard
>   ```

### Option B: Run Dashboard Locally on Your Laptop (Zero Server RAM & Bandwidth)

Because the Convex Dashboard connects directly from your browser to `https://api.homepet.cn`, you can run it locally without starting any dashboard container on the VPS (both production and local environments track `:latest`, so keep the server's `backend:latest` updated alongside your local `dashboard:latest`):

```bash
docker run --rm --pull always -p 6793:6791 \
  -e NEXT_PUBLIC_DEPLOYMENT_URL=https://api.homepet.cn \
  ghcr.io/convex/convex-dashboard:latest
```

Then open `http://localhost:6793` and log in with the production Admin Key.

### Option C: Localhost SSH Tunnel (No Public Subdomain Needed)

If you prefer not to visit the dashboard over the public HTTPS route, you can forward the localhost-only port `6791` over SSH while the `dashboard` container is running:

```bash
# On your local machine: forward the localhost-only port (6791 on server -> 6793 locally to avoid colliding with local dev)
ssh -L 6793:127.0.0.1:6791 user@your-server-ip
```

---

## 7. Safe Upgrades & Backups

### Upgrading Convex (`:latest` Policy: Local `test` -> CI -> `prod`)

The production stack tracks `ghcr.io/convex/convex-backend:latest` and `ghcr.io/convex/convex-dashboard:latest` (and the Convex CLI local backend automatically fetches the latest matching `convex-local-backend` release). Because backend and dashboard versions are coupled, always pull both images together when upgrading production:

1. Verify your functions against the latest local OSS Convex backend release before touching production:
   ```bash
   npm run test:backend:integration -- --check-api-spec
   ```
2. Confirm GitHub Actions CI (`backend-integration` / `ci-gate`) is green on `main`.
3. Take a fresh production backup (below), then pull both `backend:latest` and `dashboard:latest` on the VPS and recreate the running containers (include `--profile dashboard` on `up -d` if `dashboard` is currently running so both stay on matching versions):
   ```bash
   docker compose -p pet-sitting-prod -f deploy/convex/docker-compose.yml --env-file deploy/convex/.env.prod --profile dashboard pull
   docker compose -p pet-sitting-prod -f deploy/convex/docker-compose.yml --env-file deploy/convex/.env.prod up -d
   # Or, if dashboard is running continuously:
   docker compose -p pet-sitting-prod -f deploy/convex/docker-compose.yml --env-file deploy/convex/.env.prod --profile dashboard up -d
   ```

### Backups

Run scheduled backups for both PostgreSQL and `/convex/data`, and/or take portable point-in-time logical snapshots with `npx convex export`:

```bash
# Dump production Postgres database + /convex/data volume (retains last 7 days by default; override via RETENTION_DAYS, or set 0 to disable pruning).
# Set INCLUDE_CONVEX_DATA=false if S3 object storage is configured.
./deploy/scripts/backup-postgres.sh /var/backups/pet-sitting

# Logical point-in-time Convex snapshot (tables + file storage)
mkdir -p ./backups
npx convex export --env-file .env.production --path ./backups/convex-prod-$(date -u +%Y%m%d).zip --include-file-storage
```

> Note: When not using S3, `backup-postgres.sh` backs up PostgreSQL and `/convex/data` sequentially; for strict point-in-time consistency between DB metadata and stored files/modules, prefer `npx convex export --include-file-storage` (or pause the backend briefly before running a cold physical backup, or configure S3/R2 storage for production).

---

## 8. MiniProgram CI Egress Proxy (Zero Build Load on the VPS)

To satisfy WeChat MiniProgram CI's static IP whitelist without running a self-hosted GitHub Actions Runner or compiling `miniprogram-ci` on this 2 vCPU / 2 GiB VPS, `.github/workflows/miniprogram-release.yml` and `.github/workflows/miniprogram-preview.yml` run compilation on `ubuntu-latest` and tunnel only `miniprogram-ci` HTTPS requests (`MINIPROGRAM_PROXY` -> `ci.proxy()`) through a locked-down localhost `tinyproxy` on the VPS (~3 MiB RAM, zero public proxy ports):

1. **Install and lock down `tinyproxy` (loopback-only, HTTPS port `443` + WeChat domain allowlist):**
   ```bash
   sudo apt-get update && sudo apt-get install -y tinyproxy
   sudo tee /etc/tinyproxy/wechat-allowlist > /dev/null <<'EOF'
   (^|\.)servicewechat\.com$
   (^|\.)weixin\.qq\.com$
   EOF
   sudo tee /etc/tinyproxy/tinyproxy.conf > /dev/null <<'EOF'
   User tinyproxy
   Group tinyproxy
   Port 8888
   Listen 127.0.0.1
   Allow 127.0.0.1
   Timeout 600
   LogLevel Warning
   MaxClients 16
   DisableViaHeader Yes
   ConnectPort 443
   Filter "/etc/tinyproxy/wechat-allowlist"
   FilterURLs Off
   FilterType ere
   FilterCaseSensitive Off
   FilterDefaultDeny Yes
   EOF
   sudo mkdir -p /etc/systemd/system/tinyproxy.service.d
   sudo tee /etc/systemd/system/tinyproxy.service.d/limits.conf > /dev/null <<'EOF'
   [Service]
   CPUQuota=15%
   MemoryMax=32M
   OOMScoreAdjust=900
   EOF
   sudo systemctl daemon-reload && sudo systemctl enable tinyproxy && sudo systemctl restart tinyproxy
   ```
2. **Create a forward-only SSH user (`mp-proxy`, no shell, locked to `127.0.0.1:8888`):**
   ```bash
   sudo useradd -r -m -s /usr/sbin/nologin mp-proxy
   sudo install -d -m 700 -o mp-proxy -g mp-proxy /home/mp-proxy/.ssh
   # Put the dedicated Ed25519 public key into /home/mp-proxy/.ssh/authorized_keys with:
   #   restrict,port-forwarding,permitopen="127.0.0.1:8888" ssh-ed25519 AAAA... github-actions-mp-proxy
   sudo tee /etc/ssh/sshd_config.d/90-mp-proxy.conf > /dev/null <<'EOF'
   Match User mp-proxy
       PasswordAuthentication no
       PubkeyAuthentication yes
       AllowTcpForwarding local
       PermitOpen 127.0.0.1:8888
       X11Forwarding no
       AllowAgentForwarding no
       PermitTTY no
   EOF
   sudo sshd -t && sudo systemctl reload ssh
   ```
3. **Configure GitHub `production` Environment secrets** (Settings -> Environments -> `production`):
   - `MINIPROGRAM_PROXY_HOST`: VPS static IP
   - `MINIPROGRAM_PROXY_KNOWN_HOSTS`: output of `ssh-keyscan -p 22 <VPS_IP>`
   - `MINIPROGRAM_PROXY_SSH_KEY`: dedicated Ed25519 private key for `mp-proxy`
   - Optional environment variables: `MINIPROGRAM_PROXY_USER` (default `mp-proxy`), `MINIPROGRAM_PROXY_PORT` (default `22`), `MINIPROGRAM_PROXY_REMOTE_PORT` (default `8888`).
