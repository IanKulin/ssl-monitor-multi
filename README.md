# SSL Monitor (multi-tenant)

SSL Monitor watches the TLS certificates of a list of hostnames and alerts the owner by email or [ntfy](https://ntfy.sh) when a certificate moves into a warning or critical state, or stops validating. Anyone can register with an email address; each account has its own sites, settings, results and notification history.

It's a server-rendered Express 5 app on Node 26 (TypeScript via type stripping, no build step), with SQLite for storage. The full behaviour is in [`docs/SPECIFICATION.md`](docs/SPECIFICATION.md), and the conventions come from [`docs/SSR_Playbook.md`](docs/SSR_Playbook.md).

## Running locally

Prerequisites: Node 26.

```sh
npm install
cp .env.example .env   # then fill in the required values
npm run dev            # or: npm start
```

Generate secrets with `openssl rand -hex 32`. Each `*_SECRET` needs at least 32 characters, and `ENCRYPTION_KEY` must be exactly 64 hex characters. For plain-HTTP local development, set `SECURE_COOKIE=false` and `TRUST_PROXY=0`.

## Configuration

Every environment variable, with its default and validation rules, is listed in [spec §3](docs/SPECIFICATION.md#3-configuration-env) and documented in [`.env.example`](.env.example). The app refuses to start if a required value is missing or malformed, and it prints the full list of problems.

Some values matter more than others:

- `ENCRYPTION_KEY` encrypts users' Postmark tokens and ntfy URLs. If you lose it, those values can't be recovered: back it up with your other secrets.
- `SYSTEM_POSTMARK_*` is used only for account emails (verification, password reset, notices). Certificate alerts always go through each user's own Postmark token.
- `TRUST_PROXY` has no default. Use `1` behind a single reverse proxy, or `0` when the app is exposed directly.
- `POSTMARK_API_URL`, `TEST_HOST_MAP` and `ALLOW_PRIVATE_TARGETS` are for tests only. The first two are ignored unless `NODE_ENV=test`.

### Operator note: closing registration

Self-registration is the only way to create accounts. To stop new sign-ups, set `REGISTRATION_OPEN=false` and restart. The Register link disappears and `/register` returns 404. Existing users, and registrations already waiting for confirmation, are unaffected. To add someone later, reopen registration for a while.

Admins are the accounts whose emails appear in `ADMIN_EMAILS`. Admin status isn't stored, so changes take effect on restart.

## Docker

```sh
npm run docker:build
docker compose up -d
```

The image is based on `node:26-alpine` and runs as the non-root `node` user (uid 1000), with a `HEALTHCHECK` on `/health`. SQLite files live in `/app/data`, bind-mounted from `./data`. That directory must be writable by uid 1000. Compose loads `.env` through `env_file:`, and the app drains running checks and in-flight requests within 9 seconds of `SIGTERM`.

## Tests

Prerequisites:

- Node 26
- `openssl` on `PATH`, which generates the local TLS fixtures
- `npx playwright install chromium`

```sh
npm run typecheck
npm run lint
npm run test:unit
npm run test:e2e
```

- **Unit tests** (`node:test`, `tests/unit/`) cover config, crypto, the database layer, hostname rules, the SSRF blocklist, the certificate check against local TLS fixtures, the scan queue, result sorting, notification state, templates and the Postmark and ntfy clients.
- **E2E tests** (Playwright, `tests/e2e/`) wipe `data/test/` and start a Postmark stub, local TLS fixture servers and an ntfy HTTPS stub. They seed users, then spawn the app as a child process with `NODE_ENV=test`. Each spec uses its own `X-Forwarded-For` so rate limits don't collide. When the run finishes, teardown checks the app logs for any captured code, token or secret and fails the run if one appears.

To generate the TLS fixtures by hand, run `npm run fixtures`. To check a real host from the command line, run `node scripts/check.ts example.com`.

## Project layout

```
src/          server.ts, app.ts, config, crypto, db/, scan/, notify/, mail/, routes/, middleware/
views/        EJS templates (layout partials + one per page)
public/css/   style.css (custom properties, light/dark)
scripts/      make-fixtures.ts, check.ts
tests/        unit/, e2e/ (specs, stubs, harness), helpers/
```
