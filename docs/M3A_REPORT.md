# M3a — PostgreSQL persistence foundation handoff

Implemented on `feat/persistence-api` over reviewed M2b/main `239e5cf48c6ee213a177d69bccf229b98192d0f0`. The initial working tree was clean and the existing 282 tests passed before implementation. M3a is ready for independent review. Nothing was committed, pushed, merged or deployed. R06/R07 remain incomplete; M3b is not authorized.

## Delivered scope and files

| Area                | Files and responsibility                                                                                                       |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Relational model    | `apps/api/prisma/schema.prisma`, `prisma.config.ts`, `prisma/migrations/202611270001_m3a/migration.sql`, `migration_lock.toml` |
| Repository boundary | `apps/api/src/persistence/client.ts`, `conversions.ts`, `snapshot.ts`                                                          |
| Synthetic bootstrap | `apps/api/src/persistence/seed.ts`, `apps/api/scripts/seed.ts`                                                                 |
| Verification        | `apps/api/test/conversions.test.ts`, `persistence.database.test.ts`, `database.helpers.ts`, root `vitest.database.config.ts`   |
| Reproducibility     | Root/API package scripts and lockfile, TypeScript/Vitest configuration, generated-file ignores, CI database job                |
| Milestone gate      | AGENTS, README, architecture, requirements and implementation documents; historical report status pointers                     |

Domain source, existing domain tests, fixtures, financial formulas, graph semantics and planner ranking are unchanged. No endpoints, evidence-review service, saved-evaluation service, selection/idempotency application logic, UI, AI or cloud resources were added.

## Dependency and runtime decisions

The owner explicitly approved installation of these exact versions, Prisma binaries, Docker Desktop startup and the isolated PostgreSQL service:

| Dependency                                       | Version               | Purpose                                                               |
| ------------------------------------------------ | --------------------- | --------------------------------------------------------------------- |
| `prisma`, `@prisma/client`, `@prisma/adapter-pg` | 7.10.1 each           | Matching CLI, generated ESM client and PostgreSQL adapter             |
| `pg`, `@types/pg`                                | 8.23.1 each           | Driver and types; direct SQL for database integrity/concurrency tests |
| `tsx`                                            | 4.21.0                | Explicit TypeScript seed runner                                       |
| `@funding-guard/domain`                          | Local workspace 0.0.0 | Existing public evaluator and contracts                               |

Verified with Node 24.21.0, npm 11.19.0 and TypeScript 5.9.3. The installed Prisma package declares Node `^20.19 || ^22.12 || >=24.0` and TypeScript `>=5.4.0`; the approved workspace satisfies both. Runtime client uses the PostgreSQL driver adapter, with a small four-connection pool and explicit configuration. No connection strings are logged by the adapter. Generation targets ignored `apps/api/src/generated/prisma`; lint/format exclude generated code while TypeScript checks consumers. Generation is explicit after `npm ci --ignore-scripts`, before quality checks and database tests. See the [Prisma system requirements](https://www.prisma.io/docs/orm/v7/reference/system-requirements) and [configuration reference](https://www.prisma.io/docs/orm/v7/reference/prisma-config-reference).

At the initial handoff, `npm audit --json` exited 1 with four reported package advisories: three high entries represented the same Effect ReDoS advisory through `effect` → `@prisma/config` → `prisma`; one low entry was nested esbuild in tsx (Windows development-server file access). The November 28 review below records the subsequent approved remediation and zero-advisory audits, including the remaining bundled-CLI limitation. No production security certification is claimed. No Prisma downgrade or automatic audit fix was applied. Existing npm user configuration also prints an unrelated `python` configuration warning.

## Relational model and integrity

Business owns a currency, snapshot version, explicit as-of/horizon and current policy version. Projects scope accounts, obligations, milestones and expected receipts. Monetary fields are PostgreSQL `bigint`; business dates are `date`; audit fields use `timestamptz(6)`.

Financial entities use composite business/entity keys. Foreign keys carry the business scope through project/account ownership, receipts, revisions, evidence and policy relationships, so a valid ID from another business cannot satisfy the reference. Indexes cover scoped primary keys, policy children, graph targets, evidence status/matches and decision history.

An obligation has a non-null current revision ID. The composite foreign key `(businessId, id, currentRevisionId)` must reference `(businessId, obligationId, id)` on an immutable revision. Every revision requires `verifiedAt`; unverified proposals belong in Evidence. Each obligation/version pair is unique. The current-pointer constraint is deferred until transaction commit, allowing an obligation and its first revision to be inserted together, but never permitting a committed obligation without its own verified revision. History is retained; only the current revision contributes amount, due date and mandatory status to a snapshot. Updating a pointer never adds old and new obligations together.

Business/current-policy is similarly mandatory and deferred for bootstrap. FundingPolicy, AccountReserve and TransferPermission records are versioned; SQL triggers reject their updates/deletes. Directional permissions and reserves have scoped composite keys. Future policy writers must create a complete new version and advance the business pointer under the shared lock. Adding children to a published policy is an application prohibition, not enforced by these immutability triggers.

Dependency uses explicit obligation/milestone source columns and milestone/receipt target columns, each with scoped foreign keys. A check enforces exactly the columns selected by the endpoint types, forbids obligation-to-receipt edges and milestone self-loops, and the enum restricts relationships to completion prerequisites. Three endpoint-pair unique constraints prevent duplicate supported edge types. There are no unconstrained polymorphic references.

Evidence retains source type/reference/text, observation and recording timestamps, original AI output, extracted fields/metadata, human corrections and later review fields. Optional matched-obligation/compared-revision references are scoped to the same obligation and business. SQL rejects deletion, source replacement, overwriting recorded extraction/corrections and changing an already recorded review. Future extraction attempts or further corrections must preserve earlier records. No extraction or human confirmation workflow exists yet. Only evidence ID, business, match, status and materiality enter the financial snapshot.

DecisionEvaluation stores immutable input/result JSON objects, captured snapshot/policy/engine versions, horizon and timestamp. DecisionSelection is separate and immutable: one selection per business/decision, and one `(business, operation, idempotencyKey)`. It retains a request hash, plan ID and acknowledgements. Constraints prepare storage only; they do not prove freshness, request equivalence, candidate validity or successful idempotent replay.

Custom SQL also enforces nonnegative money, positive versions, valid supported date ranges, a 30-day inclusive horizon, distinct directional endpoints and basic JSON object shapes. Do not replace migrations with `prisma db push`: Prisma schema alone does not express the custom checks, deferred constraints or preservation triggers.

Application/domain invariants remain explicit: identifier grammar and cross-type uniqueness, whole-graph cycle detection, complete reserve coverage, account/as-of alignment, checked aggregate arithmetic, semantic evidence review, policy publication discipline, writer locking/version advancement, authorization and selection/idempotency behavior. Database owners can bypass protections; this is synthetic prototype integrity, not production access control.

## Snapshot algorithm and failure cases

`readFinancialSnapshot(client, businessId)` starts one read-only Repeatable Read transaction. It reads the business version first, then all business-scoped snapshot rows and the captured current policy. Mapping selects current revisions, converts bigint fields only if nonnegative and at most `Number.MAX_SAFE_INTEGER`, and converts dates only from valid UTC-midnight Date objects to canonical calendar strings. Nullable due/target/expected dates remain null; empty graph arrays remain present. No raw bigint or source document enters JSON output.

The mapper invokes the existing public `evaluateSnapshot` and returns its normalized snapshot. It does not reproduce funding or exposure calculations. Unknown businesses, unsafe bigint values, invalid dates and malformed snapshots fail with stable `PersistenceDataError` codes; driver/connection failures propagate rather than returning partial data. Domain validation catches malformed persisted graphs and incomplete policies. Unknown material dates are valid uncertainty and continue to block selection through existing domain rules.

Repeatable Read means a concurrent commit can make the returned snapshot old, but cannot make it contain an old version alongside new balances. That distinction matters: freshness checks are still required at selection time. See the [Prisma transaction documentation](https://www.prisma.io/docs/orm/v7/prisma-client/queries/transactions).

## M3b writer protocol preparation

Every future decision-relevant writer must start a short transaction, lock the scoped Business row with `SELECT ... FOR UPDATE` **before reading mutable facts**, validate, persist history and current state, increment snapshotVersion once, then commit. This includes evidence arrival/extraction/review, balances, obligations, policies, permissions and graph changes. No network or AI calls occur while holding the lock.

Selection takes the same lock, checks successful replay/request identity and freshness, revalidates the stored candidate and writes its immutable selection. It neither increments financial version nor moves/reserves funds. M3b must implement and test both update-first and selection-first orderings, duplicate requests and changed-payload conflicts. M3a introduces no general writer helper and claims none of those workflows complete.

## Migration and seed procedures

README contains default-development commands and the separately named test Compose project. In this run the reused PostgreSQL 17 service was started as `funding-guard-m3a` with database `funding_guard_m3a_test`, loopback port 15433 and dedicated volume `funding-guard-m3a_postgres-data`. No existing database or volume was reset. The container and volume remain available for review. The image is `postgres:17-bookworm`, a major-version tag rather than an immutable digest pin.

Exact isolated target commands used after approval:

```sh
POSTGRES_DB=funding_guard_m3a_test POSTGRES_PORT=15433 docker compose --project-name funding-guard-m3a --env-file .env.example up -d --wait postgres
DATABASE_URL=postgresql://funding_guard:synthetic_local_only@127.0.0.1:15433/funding_guard_m3a_test npm run db:migrate
DATABASE_URL=postgresql://funding_guard:synthetic_local_only@127.0.0.1:15433/funding_guard_m3a_test npm run db:status
DATABASE_URL=postgresql://funding_guard:synthetic_local_only@127.0.0.1:15433/funding_guard_m3a_test npm run db:seed
DATABASE_URL=postgresql://funding_guard:synthetic_local_only@127.0.0.1:15433/funding_guard_m3a_test npm run db:seed
```

The migration applied successfully; status reported up to date. The seed returned `CREATED`, then `UNCHANGED`. All values above are public synthetic local credentials, not secrets.

The fixture is the sole financial baseline: Kitchen $12,000/$8,000 obligation, Bathroom $3,000/$7,000, Office $8,000/$6,000, the installation milestone, $15,000 expected receipt, two prerequisite edges, existing permissions/zero reserves and empty evidence. It preserves November 26–December 25, 2026. Seeding uses one transaction and a bootstrap advisory lock before a business row exists. It accepts empty storage or an exact normalized baseline with expected revision/policy counts and no decisions. Mismatched or unrelated data causes failure, never deletion. Run bootstrap with ordinary writers stopped; it is deliberately separate from the future financial mutation protocol.

## Verification results

| Actual command                                                                                                                    | Result                                                                                 |
| --------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| Baseline `npm test` before edits                                                                                                  | 282 passed, 9 files                                                                    |
| `npm run db:validate && npm run db:generate`                                                                                      | Schema valid; Prisma Client 7.10.1 generated                                           |
| `npm run check`                                                                                                                   | Passed generation, lint, format, strict type checks, 296 tests in 10 files, Vite build |
| `DATABASE_TEST_URL=postgresql://funding_guard:synthetic_local_only@127.0.0.1:15433/funding_guard_m3a_test npm run check:database` | Passed validation/generation and 38 real PostgreSQL tests                              |
| Migration/status and two seed commands above                                                                                      | Applied one migration, up to date, CREATED then UNCHANGED                              |
| `npm ls prisma @prisma/client @prisma/adapter-pg pg @types/pg tsx`                                                                | Approved versions resolved without invalid dependency errors                           |
| `npm audit --json`                                                                                                                | Exit 1; four advisories described above                                                |

Final `npm run format:check`, `git diff --check` and `docker compose --env-file .env.example config --quiet` also passed. `git diff --exit-code -- packages/domain packages/contracts apps/web fixtures compose.yaml` confirmed those existing areas were unchanged; generated Prisma output is ignored.

Total: **334 passing tests**, consisting of the unchanged 282-test baseline, 14 conversion tests and 38 database tests. Full checks retain all prior domain example/property assertions. The web build remains an empty tooling entry and does not establish product UI readiness.

Database tests use real PostgreSQL and fresh randomly named schemas; one test invokes the actual Prisma migration CLI and checks its migration ledger. Coverage includes exact normalized seed retrieval, JSON-safe output, current/historical revision behavior, original/revised evaluator and planner outcomes, cross-obligation/business references, duplicate relationships, negative/unsafe money, typed edge shape, graph cycles, null dates, malformed policy data, immutable history/evidence and selection uniqueness constraints. The revised $10,000 Kitchen bill yields the existing $2,000 + $2,000 alternative; the original $4,000 transfer instead exposes the $15,000 receipt.

The concurrency test uses separate writer, repository and observation connections. Writer locks Business and takes an exclusive Account table lock. Reader captures the old version and then blocks at Account. The observer waits for PostgreSQL's lock acknowledgement, not an arbitrary sleep. Writer updates balance and version and commits. The pending reader returns version 1/$12,000; a subsequent reader returns version 2/$13,000. This proves coherence across a controlled commit, not M3b selection locking.

Initial database execution was blocked by sandbox loopback permissions (`EPERM`); the approved escalated run executed and passed. Initial binary download also required approved network access. A targeted formatting invocation rejected ignore files without parsers; the final repository format check passed. No tests were weakened to address these operational failures.

CI now has quality and PostgreSQL database jobs. Both generate Prisma explicitly; database tests require a loopback synthetic test URL and never silently skip. The workflow was configured locally; no remote CI execution or branch-protection change is claimed. The owner should require the database job alongside quality when integrating the reviewed milestone.

## Review focus and owner explanation

Review the deferred circular foreign keys, custom SQL preservation triggers, current-only revision mapping and coherent transaction boundary. Review the documented application-only policy publication and writer protocol, plus unresolved dependency advisories. Local test credentials and schema cleanup are intentionally restricted to synthetic targets, not a production tenancy/security boundary.

Trustworthy persistence means a displayed financial recommendation can be traced to one consistent set of facts. A supplier correction replaces the current bill while preserving the old evidence; it does not double the amount owed. A concurrent update cannot combine yesterday's version with today's balance. Expected receipts remain uncertain future inflows. These guarantees make later human review and simulated selection defensible, but they do not authorize moving money or bypass the future freshness checks.

Stop for independent review. M3b, production authentication, live providers and deployment remain out of scope.

## Focused dependency-security and reproducibility review — November 28, 2026

Status: the owner approved the scoped Effect override, tsx upgrade and clean-install verification. The remediation is applied; final verification results are recorded below. This section supersedes the earlier limited audit assessment, while retaining the historical implementation results. The owner independently confirmed `npm run check` passed 296 tests. Their database check stopped during setup because `DATABASE_TEST_URL` was absent; that was not a failed database assertion. README now gives the full isolated test invocation and explains the distinct variables and deliberate setup failure. Test behavior is unchanged.

### Pre-remediation installed paths and npm classification

Actual command: `npm explain prisma @prisma/config effect tsx esbuild` (exit 0), checked against installed manifests and package-lock flags. Paths below start at workspace `@funding-guard/api`, unless otherwise specified.

| Package        | Installed version and location                  | Declared path and lockfile classification                                                                                              |
| -------------- | ----------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| prisma         | 7.10.1, `node_modules/prisma`                   | Direct API devDependency; also runtime `@prisma/client@7.10.1` → optional peer `prisma: *`; lockfile `devOptional: true`, not dev-only |
| @prisma/config | 7.10.1, `node_modules/@prisma/config`           | prisma → exact @prisma/config; `devOptional: true`                                                                                     |
| effect         | 3.20.0, `node_modules/effect`                   | prisma → @prisma/config → exact effect 3.20.0; `devOptional: true`                                                                     |
| tsx            | 4.21.0, `node_modules/tsx`                      | Direct API devDependency, also optional peer of Vite 7.3.8; `dev: true`                                                                |
| esbuild        | 0.27.7, `node_modules/tsx/node_modules/esbuild` | tsx 4.21.0 → `~0.27.0`; `dev: true`, vulnerable                                                                                        |
| esbuild        | 0.28.2, `node_modules/esbuild`                  | Vite 7.3.8 → `^0.27.0 \|\| ^0.28.0`; `dev: true`, patched                                                                              |

Vite is a direct root/web devDependency and is also reached through Vitest 4.1.12, @vitest/mocker and @vitejs/plugin-react. npm deduplicates tsx across its API declaration and Vite optional-peer path. @prisma/client's own published devDependencies do not install as transitive dependencies; its optional **peer** relationship is the relevant edge here.

`npm audit --json` exited 1 with four affected package entries (three high, one low), representing two underlying advisories. `npm audit --omit=dev --json` exited 1 with three high entries, all the Effect advisory propagated through @prisma/config and prisma. Omitting dev-only packages removes tsx/esbuild from this audit, but does not remove the optional production peer path from @prisma/client. Optional means the client does not require npm to install the peer when absent; it does not mean npm ignores the peer once our development declaration supplies it. Moving Prisma to devDependencies cannot fix this: it is already there. Do not edit lockfile classification flags or omit optional dependencies to hide the report. See [npm peer dependency metadata](https://docs.npmjs.com/cli/v11/configuring-npm/package-json/#peerdependenciesmeta).

### Appropriate CLI placement and deployment implications

Retain Prisma as an API devDependency. Local generation, migrations and both CI jobs install development tools explicitly through `npm ci --ignore-scripts`. Generated Prisma client, @prisma/client runtime, adapter-pg and pg support database queries without invoking the CLI or loading prisma.config.ts.

For the intended later ECS/Fargate architecture, generate/compile in a build stage with development dependencies and supply Prisma plus schema/config/migrations in a dedicated release/migration stage or task. A final application image can use generated/compiled artifacts and runtime dependencies; it need not execute migrations at application startup. If migrations are instead run inside that same final image, that image must deliberately include the CLI. Merely declaring it dev-only or running `npm ci --omit=dev` is not proof of exclusion with this optional-peer graph. Final-image packaging, compiled backend distribution and image contents must be verified in the later authorized hosting milestone; none is implemented or claimed here. Prisma's [v7 deployment guidance](https://www.prisma.io/docs/orm/v7/prisma-client/deployment/deploy-database-changes-with-prisma-migrate) likewise requires the CLI to be available wherever migrations execute.

### Advisory reachability and residual bundled-code limitation

[GHSA-7589-6fvf-x4pw](https://github.com/Effect-TS/effect/security/advisories/GHSA-7589-6fvf-x4pw) concerns decoding attacker-controlled strings through multi-string-span `Schema.TemplateLiteral` regexes; Effect 3.22.1 is patched. Inspection of application persistence/seed imports found no Effect schema use. Installed `@prisma/config/dist/index.js` loads Effect and validates configuration with Struct, String, NonEmptyString, Boolean, Array, optional, NullOr and Any schemas. It calls `decodeUnknownEither`, but constructs no TemplateLiteral schema. Thus the vulnerable configuration-decoding path was not identified in the inspected code. Repository-controlled config and explicit local connection configuration are tooling inputs, not an HTTP/document ingestion surface in M3a.

However, `node_modules/prisma/build/cli.js` also contains bundled Effect-style template-literal machinery, including the lazy `[\\s\\S]*?` fragment and template-literal constructors. Inspection found exported constructor definitions and the parser's internal constructor call, but no concrete multi-string template invocation in the inspected bundle. This is a bounded static review, not an exhaustive proof against dynamic or future CLI paths. An npm override of the separately installed Effect package does **not** rewrite prebundled CLI code, and a clean npm audit cannot certify that bundled code is patched. Retain this residual upstream/tooling risk for independent review; re-evaluate when a Prisma 7 release rebuilds the bundle. No untrusted template processing or denial-of-service payload was executed.

[GHSA-g7r4-m6w7-qqqr](https://github.com/evanw/esbuild/security/advisories/GHSA-g7r4-m6w7-qqqr) requires esbuild's development file server on Windows; patched versions start at 0.28.1. The installed tsx entry/loader uses esbuild transform/transformSync, not its serve API. The current host is macOS, CI is Linux, and Vite's separate esbuild is already 0.28.2. No affected serving path was identified for current seed/tests, but updating the vulnerable nested package remains appropriate. Reachability limits do not suppress either advisory.

### Approved compatible remediation

Registry metadata was queried with `npm view prisma@7 version`, `npm view @prisma/config@7.10.1 dependencies --json`, `npm view tsx@4.21 version dependencies --json`, `npm view tsx@4.22 version dependencies --json`, `npm view tsx version dependencies engines --json`, and exact Effect/esbuild metadata. Prisma 7.10.1 is the newest stable 7.x listed at review time and still pins Effect 3.20.0. No compatible upstream Prisma 7 fix was found. Prisma 6 downgrade and Prisma 8 prerelease migration are excluded.

Approved and applied:

1. Root scoped override `"@prisma/config@7.10.1": { "effect": "3.22.1" }`. This changes the audited external dependency while retaining all Prisma packages at 7.10.1. Effect stays on major 3 with unchanged declared dependency ranges, but this intentionally overrides Prisma's exact pin; generation, config loading and real migrations must validate compatibility.
2. Pin API devDependency tsx to **4.22.0**, the first subsequent minor explicitly upgrading to esbuild 0.28. Its declared `~0.28.0` range admits the already installed patched **0.28.2**, which is now resolved by the refreshed lockfile and reproduced by clean installation. tsx 4.21.1 still requires `~0.27.0`; latest 4.23.15 is a larger unnecessary change. See the [tsx 4.22.0 release](https://github.com/privatenumber/tsx/releases/tag/v4.22.0). A second scoped esbuild override under tsx 4.21.0 would be smaller at the manifest level but force an unsupported dependency range; prefer the upstream-declared upgrade.

The owner approved these changes before installation. This review changes only root/API manifests, the lockfile, README and this report. Domain code, migration SQL, financial behavior, test assertions and the missing-URL guard remain unchanged. Prisma CLI/client/adapter remain at 7.10.1; the CLI remains a devDependency. Remove or revise the narrowly version-scoped override when a compatible upstream release includes the fix, after rerunning generation, migrations, tests and both audit views.

### Post-remediation verification

`npm install --ignore-scripts` upgraded tsx but initially retained the old Effect lock entry. `npm ls effect --all` correctly failed with `ELSPROBLEMS`, identifying 3.20.0 as invalid under the approved 3.22.1 override. A targeted `npm update effect --ignore-scripts` refreshed that entry; no forced audit fix, blanket override, manual classification change or Prisma downgrade was used.

`npm ci --ignore-scripts` then completed successfully (407 installed packages, 412 audited). A SHA-256 comparison confirmed it did not change `package-lock.json`. Subsequent `npm explain prisma @prisma/config effect tsx esbuild` and `npm ls prisma @prisma/client @prisma/adapter-pg effect tsx esbuild` exited 0: Prisma packages remained 7.10.1, external Effect was 3.22.1 (scoped override), tsx was 4.22.0, and tsx/Vite shared esbuild 0.28.2. The vulnerable nested esbuild 0.27.7 was removed. Prisma/config/Effect still have `devOptional` classification; zero audit findings come from the patched package, not reclassification.

| Actual post-change command                                                                                                        | Result                                                                                                                                          |
| --------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm ci --ignore-scripts`                                                                                                         | Exit 0; clean node_modules installation; lockfile unchanged                                                                                     |
| `npm run check`                                                                                                                   | Exit 0; Prisma generation, lint, formatting, strict type checks, **296 tests in 10 files**, Vite build passed                                   |
| `DATABASE_TEST_URL=postgresql://funding_guard:synthetic_local_only@127.0.0.1:15433/funding_guard_m3a_test npm run check:database` | Exit 0; Prisma validation/generation and **38 real PostgreSQL tests** passed, including fresh-schema migration and synchronized concurrent read |
| `DATABASE_URL=postgresql://funding_guard:synthetic_local_only@127.0.0.1:15433/funding_guard_m3a_test npm run db:seed`             | Exit 0; `UNCHANGED`, exercising tsx 4.22.0 against the existing guarded synthetic baseline                                                      |
| `DATABASE_URL=postgresql://funding_guard:synthetic_local_only@127.0.0.1:15433/funding_guard_m3a_test npm run db:status`           | Exit 0; one migration, database schema up to date                                                                                               |
| `npm audit`                                                                                                                       | Exit 0; **0 vulnerabilities**                                                                                                                   |
| `npm audit --omit=dev`                                                                                                            | Exit 0; **0 vulnerabilities**                                                                                                                   |

Final `npm run format:check` and `git diff --check` both exited 0 after the report and README updates.

The first post-clean-install `npm run check` stopped before tests with sandbox `EPERM` while Prisma attempted to update its existing engine-cache timestamp outside the workspace. The same command rerun with approved cache access passed; this was not a failed application assertion. Clean installation used the existing host and cache, not a fresh operating-system image. No remote CI run, production image inspection, Windows execution or deployment was performed.

All **334 tests** passed after remediation. The external Effect override is compatible with the exercised Prisma 7 generation/configuration/migration paths, but exceeds Prisma's exact upstream dependency pin and must remain reviewed. npm audit covers its package graph and advisory database; it does not scan or rewrite Prisma's prebundled code. The bounded reachability assessment above remains a residual limitation even with zero audit findings. The missing `DATABASE_TEST_URL` guard remains unchanged and intentional. No commit, push, merge or M3b work was performed; stop for independent review.
