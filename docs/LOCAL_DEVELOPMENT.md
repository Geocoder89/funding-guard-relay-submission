# Local development and reviewer walkthrough

Run the synthetic application locally. The following instructions are for a loopback-only development environment, not a hosted or production deployment. Do not use real bank records or production credentials.

## Prerequisites and installation

Node.js 24, npm 11, Docker Compose v2 (or native PostgreSQL), and a clone of the repository. From the repository root:

```sh
npm ci --ignore-scripts
npm run db:generate
npm run check
```

The lockfile fixes dependency versions. Prisma generation is explicit and may download its engine binaries on the first run. Generated files and npm caches are ignored. Follow `AGENTS.md` for repository work. Run checks sequentially because multiple commands generate the same Prisma client.

## Start an isolated development database

Choose an unused loopback port (the default is 5433). First verify the development Compose configuration:

```sh
docker compose --env-file .env.example config --quiet
docker compose --project-name funding-guard-review --env-file .env.example up -d --wait postgres
```

The public `.env.example` contains synthetic development values. The development service uses PostgreSQL 17, a healthcheck and a persistent named volume. Do not use an existing application database. Use the distinct project name above only if it is unused; change both the port and explicit database URL if needed.

Configure and seed a fresh synthetic database:

```sh
export DATABASE_URL=postgresql://funding_guard:synthetic_local_only@127.0.0.1:5433/funding_guard
export FUNDING_GUARD_MODE=development
export NODE_ENV=development
export AWS_EC2_METADATA_DISABLED=true
export EVIDENCE_EXTRACTION_MODE=disabled
export FINANCIAL_INTELLIGENCE_MODE=disabled
export FINANCIAL_INTELLIGENCE_V2_MODE=disabled
npm run db:validate
npm run db:generate
npm run db:migrate
npm run db:status
npm run build:api
npm run db:seed
PORT=3001 npm run start --workspace @funding-guard/api
```

The seed reports `CREATED` on an empty schema and `UNCHANGED` for the original baseline. Modified demo data causes an explicit refusal, not a reset. Use `db:migrate`, not `prisma db push`, because migrations contain custom constraints and triggers. Stop workspace writers before migrations or seeding.

In another terminal at the repository root:

```sh
npm run build --workspace @funding-guard/contracts
npm run dev --workspace @funding-guard/web
```

Open http://127.0.0.1:5173. Vite proxies relative API requests to port 3001. Keep both services local. Never expose the database URL in a `VITE_*` variable. The frontend has no financial fallback when the API fails; restore the API and retry. Rebuild shared contracts and restart Vite after contract changes; use `-- --force` on the Vite command if outdated dependency transforms persist.

## Walk through the funding scenario

1. Open Portfolio at snapshot 1. Identify the $4,000 Bathroom gap and the $4,000 Kitchen raw surplus.
2. Open **Review funding options**. Evaluate a $4,000 Kitchen-to-Bathroom proposal. It should be eligible for simulated selection; do not record it yet.
3. To test offline extraction instead of manual entry, stop the API and restart it in the same configured shell:

   ```sh
   EVIDENCE_EXTRACTION_MODE=mock FINANCIAL_INTELLIGENCE_V2_MODE=mock PORT=3001 npm run start --workspace @funding-guard/api
   ```

   Mock providers are local fixtures, not live inference. Otherwise leave both modes disabled and use manual evidence.

4. Open Evidence, add a supplier email with a source reference such as Kitchen Supplier Statement and the observation timestamp `2026-11-30T16:00:00.000Z`. Use this exact source text for the offline extraction fixture:

   > Kitchen bill-a outstanding balance USD 10,000.00 due 2026-12-01.

   Choose the offline extraction action, or submit manual evidence. A different excerpt may return an unresolved mock result. Material pending evidence blocks selection.

5. Review against the source. Independently confirm Kitchen obligation `bill-a`, outstanding USD 10,000.00, due December 1, 2026, and record a verification reason.
6. Reassess the original proposal explicitly using the current snapshot. Inspect the $2,000 Kitchen shortfall and $15,000 contingent receipt exposure. Compare the ranked option of $2,000 from Kitchen plus $2,000 from Office.
7. If the optional mock explanation is enabled, request it from the decision-intelligence panel. The mode label identifies the output as offline mock; the financial values and eligibility remain deterministic.
8. Record the eligible alternative as a simulated choice. Open Decision history and inspect the saved assessment and recorded plan. No money moves, and historical snapshots are not rewritten.

The fixed business horizon is November 26–December 25, 2026. The timestamp above is a synthetic observation date, not today's date. If a date validation error occurs, use the full ISO timestamp including seconds and UTC suffix.

## Validate the repository

Use disabled providers and run the checks sequentially:

```sh
npm run check
npm run smoke:api
docker compose --env-file .env.example config --quiet
git diff --check
```

`npm run check` includes Prisma generation, lint, formatting, types, standard tests and build. It does not substitute for the PostgreSQL integration tests.

For an independent database test service, choose an unused project name and port:

```sh
POSTGRES_DB=funding_guard_m3a_test POSTGRES_PORT=15433 docker compose --project-name funding-guard-m3a --env-file .env.example up -d --wait postgres
DATABASE_TEST_URL=postgresql://funding_guard:synthetic_local_only@127.0.0.1:15433/funding_guard_m3a_test npm run check:database
```

The tests use their own temporary schemas in this explicitly named loopback test database. `DATABASE_URL` does not substitute for `DATABASE_TEST_URL`. Missing test configuration fails intentionally; do not skip database tests or point them at production. The database suite does not seed the API's public schema.

Optional separate dependency checks (network access required): `npm audit --audit-level=high` and `npm audit --omit=dev --audit-level=high`. A fresh audit was not included in the December 19 local validation.

Stop the API and Vite, then stop each Docker project you created:

```sh
docker compose --project-name funding-guard-review --env-file .env.example down
POSTGRES_DB=funding_guard_m3a_test POSTGRES_PORT=15433 docker compose --project-name funding-guard-m3a --env-file .env.example down
```

These commands retain named volumes. Do not remove volumes or reset databases unless you intentionally want to discard their synthetic state.

## Native PostgreSQL alternative

Choose an installed PostgreSQL toolchain on PATH and an unused port. Set up a new, disposable data directory. Run these commands in Bash from the repository root. `DEMO_PG_PORT=15435` is only an example.

```bash
mkdir -p .cache
DEMO_PG_DIR="$(mktemp -d "$PWD/.cache/fg-native.XXXXXX")"
DEMO_PG_PORT=15435
printf '%s\n' synthetic_local_only | initdb -D "$DEMO_PG_DIR/data" \
  -U funding_guard --auth=scram-sha-256 --pwfile=/dev/stdin
pg_ctl -D "$DEMO_PG_DIR/data" -l "$DEMO_PG_DIR/postgres.log" \
  -o "-h 127.0.0.1 -p $DEMO_PG_PORT -k ''" -w start
PGPASSWORD=synthetic_local_only createdb -h 127.0.0.1 -p "$DEMO_PG_PORT" \
  -U funding_guard funding_guard_m3a_test
export DATABASE_URL="postgresql://funding_guard:synthetic_local_only@127.0.0.1:$DEMO_PG_PORT/funding_guard_m3a_test"
export DATABASE_TEST_URL="$DATABASE_URL"
```

Retain the shell with `DEMO_PG_DIR`. Stop the server with `pg_ctl -D "$DEMO_PG_DIR/data" -m fast -w stop` after stopping the API and Vite. If the directory is disposable, review its path and remove it after shutdown. When using Docker instead, export the explicit synthetic URLs for that isolated service and use the matching project's `down` command to retain its volume. If a Docker mount is read-only, use a separate healthy native cluster and preserve the existing volume for investigation.

## Funding decision workflow and recovery

See [M4b report](M4B_REPORT.md). Enter up to 50 transfers with exact USD amounts, or remove all rows and choose one alternatives destination. Assessments use immutable server-saved inputs. Selection records a simulation only and requires current decision detail plus server-side atomic revalidation.

A selection attempt is saved in session storage before dispatch. If its outcome is uncertain, use **Check and retry original selection**. The same request and key are preserved across internal navigation and reload in the same tab. Do not clear storage or close the tab while recovery is pending. After reload, decision detail is fetched before the identical retry; a later stale snapshot does not prevent recovery of a successful prior selection. If session storage is unavailable, new selection is blocked.

## Manual evidence and decision history (M4c)

See [M4c report](M4C_REPORT.md). Evidence sources and manual observations remain distinct from current verified facts. Review requires an explicit outstanding USD amount, due date, target and reason; observation values are not adopted automatically. Unknown observed fields and zero amounts are supported. Confirmation replaces the verified revision; dismissal preserves the source without changing the obligation. Material unresolved evidence permits diagnostics and blocks simulated selection.

Evidence mutation endpoints have no idempotency key. An uncertain submission/review blocks conflicting actions across navigation and same-tab reload. **Reconcile from server records** performs reads only. A reviewed record establishes its existing outcome; matching submission text alone does not prove success. Explicitly inspect and adopt an existing matching record to use it without resubmitting, or preserve uncertainty and reconcile again. No automatic mutation retry is offered. Closing the tab or clearing session storage loses local recovery context; inspect authoritative records before further mutations. The existing funding-selection journal is separate and remains intact.

History uses `{ items, next }` keyset pagination with both `beforeAt` and `beforeId`. Opening a record refreshes its detail. Saved assessments are immutable; reassessment copies the request into a fresh composition form and requires a new explicit evaluation. Historical records never offer selection or imply cash movement/reservation.

## Further technical references

- [Offline extraction report](M5A_REPORT.md)
- [Bedrock adapter and request size preflight](M5B_ADAPTER_REPORT.md#m5b2-synthetic-request-size-preflight)
- [Grounded narrative and historical validation](M5C_INTELLIGENCE_V2_LIVE_EVALUATION_REPORT.md)
- [Live evidence-to-decision acceptance](M5D_EVIDENCE_INTELLIGENCE_LIVE_EVALUATION_REPORT.md)

Live Bedrock requires separate explicit authorization, credentials, and governed inference configuration. It is not needed for local validation or the offline walkthrough.
