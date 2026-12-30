# Development, Configuration & Deployment Guide

This guide covers local development setup, administrator bootstrapping, environment configuration, database migrations, testing, production VPS deployment, and troubleshooting for **WessBids**.

---

## 1. Prerequisites

| Tool | Minimum Version | Purpose |
| --- | --- | --- |
| **Docker & Docker Compose** | Docker 24+ / Compose v2 | PostgreSQL 17 database and containerized full-stack runs |
| **Rust & Cargo** | Stable (`rustup`) | Building `auction-backend`, `auction-worker`, `bootstrap-admin` |
| **Node.js & pnpm** | Node 22+ / pnpm 12+ | Next.js 16 frontend development and builds |
| **sqlx-cli** *(optional)* | `0.8.x` | Manual migration management (`cargo install sqlx-cli --no-default-features --features rustls,postgres`) |

---

## 2. Native Local Development Setup

### Step 1: Start PostgreSQL 17
The included Compose service automatically runs `docker/postgres/init-databases.sql` to create both `verizon_auction` (development) and `verizon_auction_test` (integration tests) in UTC:

```bash
docker compose up -d postgres
```

Verify Postgres is healthy:
```bash
docker compose ps postgres
```

### Step 2: Configure Backend & Run Migrations
```bash
cd backend
cp .env.example .env
```
Edit `backend/.env` if needed. Note that `docker-compose.yml` binds PostgreSQL to host port `${POSTGRES_PORT:-5433}` by default to avoid colliding with a local PostgreSQL installation on `5432`—match `DATABASE_URL` / `TEST_DATABASE_URL` in `backend/.env` to whichever port your PostgreSQL instance listens on.

Run migrations either via `sqlx-cli`:
```bash
sqlx migrate run
```
or by setting `DB_RUN_MIGRATIONS=true` when starting `bootstrap-admin` or `auction-backend`.

### Step 3: Bootstrap the Initial Administrator Account
Public registration creates `customer` accounts only. Create your first `admin` account using the idempotent `bootstrap-admin` binary (password must be at least 12 characters with upper, lower, digit, and symbol):

```bash
cd backend
DB_RUN_MIGRATIONS=true cargo run --bin bootstrap-admin -- \
  --email admin@example.com \
  --username admin \
  --name "Platform Administrator" \
  --password 'ChangeMe!Strong2026'
```

Running `bootstrap-admin` again with an existing email safely skips without modifying the account. Additional administrators can also be created from `/admin/customers` using the Role selector.

### Step 4: Start the Rust API (and Optional Background Worker)
```bash
cd backend
cargo run --bin auction-backend
```
- API listens on `http://127.0.0.1:8080`
- Swagger UI: `http://127.0.0.1:8080/swagger-ui`
- Health / Readiness: `http://127.0.0.1:8080/health` and `http://127.0.0.1:8080/ready`

*(Optional second terminal for background job processing:)*
```bash
cd backend
cargo run --bin auction-worker
```

### Step 5: Start the Next.js Frontend
```bash
cd frontend
cp .env.example .env.local
pnpm install
pnpm dev
```
- Frontend runs at `http://localhost:3000`
- `frontend/next.config.ts` proxies `/api/v1/:path*` to `API_PROXY_TARGET` (`http://127.0.0.1:8080`) so cookies (`auction_session`, `csrf_token`) stay strictly same-origin.

---

## 3. Transactional Email (Resend)

WessBids sends verification links, password reset links, account status notices, and **batch open / reopen / close alerts** to authorized online customers via Resend (`POST https://api.resend.com/emails`). Offline bidder profiles (`is_offline = TRUE`) and `.invalid` placeholder addresses are automatically skipped.

- **Development without `RESEND_API_KEY`:** Leaving `RESEND_API_KEY` blank in `APP_ENV=development` enables a zero-config dev fallback—the backend logs the exact clickable verification/reset/batch URL (with the raw `?token=...` value where applicable) to the terminal so you can test registration, resets, and batch notifications locally.
- **Production / Live Email Delivery:** Set `RESEND_API_KEY`, a verified `EMAIL_FROM` domain address (e.g., `WessBids <noreply@yourdomain.com>`), and your public `APP_BASE_URL` (e.g., `https://wessbids.yourdomain.com`).

> **Important Token Note:** Always paste the **raw verification token** from the Resend email or backend dev log (43 URL-safe characters). Never paste the 64-character hex `token_hash` stored in PostgreSQL.

---

## 4. Environment Variable Reference

### Backend & Worker (`backend/.env` or Compose `.env`)

| Variable | Default | Description |
| --- | --- | --- |
| `APP_ENV` | `development` | `development`, `staging`, or `production`. Controls CORS loopback relaxation, dev email log fallback, and strict checks. |
| `APP_HOST` / `APP_PORT` | `127.0.0.1` / `8080` | Bind interface and TCP port (`0.0.0.0` in Docker). |
| `REQUEST_TIMEOUT_SECS` | `30` | Per-request HTTP timeout in seconds. |
| `MAX_BODY_BYTES` | `10485760` | Base JSON body limit (10 MiB); multipart limit automatically expands to `MAX_UPLOAD_BYTES + 1 MiB`. |
| `CORS_ALLOWED_ORIGINS` | `http://localhost:3000,...` | Comma-separated allowed browser origins (required for cookie credentials). |
| `ENABLE_SWAGGER_UI` | `true` | Serves `/swagger-ui` and `/api-docs/openapi.json` (forced `false` in `docker-compose.prod.yml`). |
| `DATABASE_URL` | `postgres://...` | Primary PostgreSQL connection URL. |
| `TEST_DATABASE_URL` | `postgres://..._test` | Isolated test database for `--ignored` SQLx integration tests. |
| `DB_MAX_CONNECTIONS` / `DB_MIN_CONNECTIONS` | `10` / `1` | SQLx connection pool sizing (`5` / `1` for worker). |
| `DB_ACQUIRE_TIMEOUT_SECS` | `15` | Connection acquisition timeout (`5` in Docker Compose). |
| `DB_RUN_MIGRATIONS` | `false` | When `true`, runs embedded SQLx migrations automatically on startup (`true` in Docker Compose backend). |
| `SESSION_COOKIE_NAME` / `CSRF_COOKIE_NAME` | `auction_session` / `csrf_token` | Cookie names for server-side session & double-submit CSRF token. |
| `SESSION_TTL_HOURS` | `24` | Fixed session lifetime in hours. |
| `SESSION_COOKIE_SECURE` | `false` | Must be `true` behind HTTPS in production. |
| `SESSION_COOKIE_DOMAIN` | *(empty)* | Optional cookie domain scope (leave empty for exact host binding). |
| `EMAIL_VERIFICATION_TTL_HOURS` | `24` | Expiration window for registration verification tokens. |
| `PASSWORD_RESET_TTL_MINUTES` | `60` | Expiration window for single-use password reset tokens. |
| `AUTH_LOGIN_MAX_ATTEMPTS` / `AUTH_LOGIN_WINDOW_SECS` | `10` / `900` | In-process brute-force rate limit per IP/identifier. |
| `RESEND_API_KEY` / `RESEND_API_BASE_URL` | *(empty)* / `https://api.resend.com` | Resend API key and endpoint. |
| `EMAIL_FROM` / `APP_BASE_URL` | `WessBids <onboarding@resend.dev>` / `http://localhost:3000` | Sender identity and public URL used in emailed links. |
| `STORAGE_LOCAL_DIR` | `./storage` | Local persistent directory for archived original files and generated exports. |
| `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_FORCE_PATH_STYLE` | *(optional)* | S3-compatible object storage configuration for production durability. |
| `MAX_UPLOAD_BYTES` | `26214400` | Maximum spreadsheet upload size (25 MiB). |
| `WORKER_POLL_INTERVAL_MS` | `2000` | Worker queue poll interval in milliseconds. |
| `RUST_LOG` / `LOG_JSON` | `auction_backend=debug,...` / `false` | Tracing filter and structured JSON output toggle (`true` in production). |

### Frontend (`frontend/.env.local`)

| Variable | Default | Description |
| --- | --- | --- |
| `NEXT_PUBLIC_API_BASE_URL` | `/api/v1` | Browser API prefix (use `/api/v1` for same-origin proxy in dev and Nginx in prod). |
| `API_PROXY_TARGET` | `http://127.0.0.1:8080` | Server-side Next.js rewrite destination in local development. |
| `NEXT_PUBLIC_APP_NAME` | `WessBids` | Public brand name build argument. |
| `NEXT_PUBLIC_APP_URL` | `http://localhost:3000` | Canonical origin used by Next.js `metadataBase` for OpenGraph and Twitter images. |

---

## 5. Database & Migration Commands

Run from `backend/`:

```bash
sqlx migrate run       # Apply all pending migrations (01 through 15)
sqlx migrate info      # Inspect applied vs pending migration status
sqlx migrate revert    # Roll back the most recently applied migration
```

Always create paired `.up.sql` and `.down.sql` files (`sqlx migrate add -r <description>`), update the expected migration count in `backend/tests/database.rs`, and verify round-trip rollback via `cargo test --test database -- --ignored`.

---

## 6. Testing & Verification

### Backend Tests (10 Test Suites)
```bash
# Fast unit, parser, naming, statistical guard, deduction, and HTTP router tests (no DB required)
cargo test --manifest-path backend/Cargo.toml

# Full live PostgreSQL integration tests (migrations, auth lifecycle, auctions, imports,
# bidding, offline bids & invoices, pricing/analytics/history, audit logs)
# Use port 5433 if running Docker Compose's default POSTGRES_PORT=5433, or 5432 for local Postgres.
TEST_DATABASE_URL=postgres://postgres:postgres@localhost:5433/verizon_auction_test \
  cargo test --manifest-path backend/Cargo.toml -- --ignored
```

### Frontend Verification
```bash
pnpm --dir frontend lint        # ESLint (React 19 + Next.js rules)
pnpm --dir frontend typecheck   # TypeScript strict check (tsc --noEmit)
pnpm --dir frontend build       # Next.js 16 Turbopack production build
```

---

## 7. Production Single-VPS Deployment

1. **Prepare environment variables** in root `.env` (copy from `.env.example`):
   - Set a strong `POSTGRES_PASSWORD`.
   - Set `CORS_ALLOWED_ORIGINS=https://your-domain.com` and `APP_BASE_URL=https://your-domain.com`.
   - Configure `RESEND_API_KEY` and a verified `EMAIL_FROM`.
   - Configure S3 credentials (or ensure the Docker `storage_data` volume is backed up).
2. **Configure Nginx TLS:**
   ```bash
   cp docker/nginx/https.conf.example docker/nginx/prod.conf
   ```
   Update `server_name` inside `docker/nginx/prod.conf` and place your TLS certificates in `docker/nginx/certs/` (or mount Let's Encrypt certs via `docker/nginx/certbot`).
3. **Launch production stack:**
   ```bash
   docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d --build
   ```
   `docker-compose.prod.yml` automatically:
   - Removes direct host port exposure for `postgres`, `backend`, and `frontend`—only Nginx exposes `80` and `443`.
   - Enforces `APP_ENV=production`, `ENABLE_SWAGGER_UI=false`, `SESSION_COOKIE_SECURE=true`, and `LOG_JSON=true`.
   - Sets `restart: always` on every service.
4. **Bootstrap the initial production admin:**
   ```bash
   docker compose -f docker-compose.yml -f docker-compose.prod.yml exec backend \
     bootstrap-admin --email admin@your-domain.com --username admin \
     --name "Platform Administrator" --password 'YourStrongPassword!2026'
   ```
5. **Backups:** Schedule automated `pg_dump` snapshots of PostgreSQL and sync `storage_data` (or S3 bucket versioning) so immutable `original_files`, `exports`, and `audit_logs` are protected.

---

## 8. Troubleshooting

| Symptom | Root Cause & Fix |
| --- | --- |
| `Connection refused (os error 61)` or `PoolTimedOut` on backend startup | PostgreSQL container is stopped or listening on a different host port. Run `docker compose up -d postgres` and confirm `DATABASE_URL` matches `POSTGRES_PORT` (`5433` by default in `docker-compose.yml`). |
| `ports are not available: bind: address already in use` on port `5432` | A local PostgreSQL service is already bound to `5432`. Keep `POSTGRES_PORT=5433` (the Compose default) in `.env` or stop the conflicting local service. |
| Logged out immediately after browser refresh | Frontend is calling `http://127.0.0.1:8080` cross-origin instead of `/api/v1` same-origin proxy, or `SESSION_COOKIE_SECURE=true` is set over plain HTTP. Set `NEXT_PUBLIC_API_BASE_URL=/api/v1` and `SESSION_COOKIE_SECURE=false` for local HTTP dev. |
| `column "username" does not exist` when running `bootstrap-admin` | Pending migrations have not been applied yet. Run `sqlx migrate run` or prefix with `DB_RUN_MIGRATIONS=true`. |
| `This verification link or token is invalid or has expired` | Pasted the 64-character SHA-256 `token_hash` from the DB instead of the raw 43-character token from the Resend email or backend dev log, or the link was already consumed. |
| CORS blocked in local dev | Confirm `APP_ENV=development` or add your exact frontend origin (e.g. `http://localhost:3001`) to `CORS_ALLOWED_ORIGINS`. |
