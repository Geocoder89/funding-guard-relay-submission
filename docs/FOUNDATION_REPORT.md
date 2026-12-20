# Repository foundation handoff

November 26, 2026. M0a/M0b complete; stop here for owner review before M1.

Workspace: local source checkout (machine-specific path omitted).

## Outcome

Updated approved contracts and created four private npm workspaces, strict TypeScript, ESLint, Prettier, Vitest, CI and loopback-only PostgreSQL Compose configuration. Empty module entry points only: no financial algorithm, database domain schema, API listener, frontend feature or Bedrock integration. Real Bedrock remains a future core deliverable. No commit, push or AWS provisioning occurred.

## Validation results

| Command                                                 | Result                                                  |
| ------------------------------------------------------- | ------------------------------------------------------- |
| `npm run lint`                                          | Pass, zero lint warnings/errors                         |
| `npm run format:check`                                  | Pass                                                    |
| `npm run typecheck`                                     | Pass for root and all four workspaces                   |
| `npm test`                                              | Pass: one workspace-loading smoke test in one file      |
| `npm run build`                                         | Pass: Vite builds empty web entry                       |
| `npm run check`                                         | Pass: executes all five checks sequentially after fixes |
| `docker compose --env-file .env.example config --quiet` | Pass; does not start containers                         |
| `git diff --check`                                      | Pass after removing Markdown trailing whitespace        |
| `npm ls --depth=0` and `npm ls vite --all`              | Pass; all consumers resolve Vite 7.3.8                  |

Initial type-check failed because Vitest's broad Vite range resolved Vite 8 at root while web used Vite 7. Added the approved Vite 7 range at root and refreshed from the existing cache, deduplicating all consumers. No casts, skipLibCheck or relaxed compiler checks were used. Other initial checks passed. The final full check passed after resolution.

First install reported ESLint 9 as unsupported. After a separate approval, upgraded eslint/@eslint/js to 10; [ESLint support policy](https://eslint.org/version-support/) and [typescript-eslint compatibility](https://typescript-eslint.io/users/dependency-versions/) support the choice. Online installation audits reported zero known vulnerabilities; this is not a security guarantee.

## Dependencies selected and resolved

Manifest ranges constrain the selected release lines; package-lock.json records exact resolutions and integrity hashes. Node 24/npm 11 are the project toolchain. Observed local versions: Node v24.21.0, npm 11.19.0, Docker 24.0.7, Compose v2.23.3-desktop.2.

| Package                | Resolved version |
| ---------------------- | ---------------- |
| `express`              | 5.3.0            |
| `react`                | 19.3.1           |
| `react-dom`            | 19.3.1           |
| `zod`                  | 4.6.7            |
| `typescript`           | 5.9.3            |
| `eslint`               | 10.15.0          |
| `@eslint/js`           | 10.0.1           |
| `typescript-eslint`    | 8.74.0           |
| `prettier`             | 3.10.1           |
| `vitest`               | 4.1.12           |
| `fast-check`           | 4.11.0           |
| `vite`                 | 7.3.8            |
| `@vitejs/plugin-react` | 5.2.0            |
| `@types/node`          | 24.19.4          |
| `@types/express`       | 5.0.6            |
| `@types/react`         | 19.3.3           |
| `@types/react-dom`     | 19.3.0           |

Prisma/client, AWS SDK, API integration-test helpers and browser-test tooling are deferred until needed. Domain has no runtime dependencies. Install scripts were disabled; caches and generated files remain ignored inside the project.

## Files changed or added (40)

The five existing files changed are AGENTS.md and the original four docs. All others below are new. Paths are relative to the workspace shown above.

- `.editorconfig`
- `.env.example`
- `.github/workflows/ci.yml`
- `.gitignore`
- `.npmrc`
- `.nvmrc`
- `.prettierignore`
- `.prettierrc.json`
- `AGENTS.md`
- `README.md`
- `apps/api/package.json`
- `apps/api/src/index.ts`
- `apps/api/tsconfig.json`
- `apps/web/index.html`
- `apps/web/package.json`
- `apps/web/src/main.ts`
- `apps/web/tsconfig.json`
- `apps/web/vite.config.ts`
- `compose.yaml`
- `docs/AI_DESIGN.md`
- `docs/ARCHITECTURE.md`
- `docs/DOMAIN.md`
- `docs/FOUNDATION_REPORT.md`
- `docs/IMPLEMENTATION.md`
- `docs/PRODUCT.md`
- `docs/REQUIREMENTS.md`
- `eslint.config.js`
- `fixtures/README.md`
- `package-lock.json`
- `package.json`
- `packages/contracts/package.json`
- `packages/contracts/src/index.ts`
- `packages/contracts/tsconfig.json`
- `packages/domain/package.json`
- `packages/domain/src/index.ts`
- `packages/domain/tsconfig.json`
- `test/foundation.test.ts`
- `tsconfig.base.json`
- `tsconfig.json`
- `vitest.config.ts`

Generated/ignored artifacts: node_modules (including workspace links), .cache/npm, Vite/test caches and apps/web/dist. No .env was created and no PostgreSQL volume/container/image was created or pulled by this task.

## Command record

Commands below summarize all shell command forms used; inspection and polling commands were repeated as needed. Inline edit scripts changed only project documentation/configuration, not application behavior.

- Inspection: `pwd`; `rg --files --hidden -g '!.git' -g '!node_modules'`; `git status --short`; `cat AGENTS.md docs/PRODUCT.md docs/DOMAIN.md docs/REQUIREMENTS.md docs/ARCHITECTURE.md`; `cat docs/DOMAIN.md`.
- Environment: `node --version`; `npm --version`; `docker --version`; `docker compose version`.
- Editing: apply_patch operations and inline `python3` scripts updated documents, removed Markdown trailing whitespace and generated this inventory/report. Two draft patch attempts failed validation without modifying files, then were applied successfully through corrected edits.
- Approved installation: `npm install --ignore-scripts --cache .cache/npm` (initial install and ESLint 10 update).
- Vite correction using already-approved packages and cache: `npm install --ignore-scripts --offline --cache .cache/npm`.
- Formatting: `npm run format`; final report formatting uses `node_modules/.bin/prettier docs/FOUNDATION_REPORT.md --write`.
- Validation: all commands in the results table, including the initial failed type-check and final successful full check.
- Dependency inspection: `npm ls vite @vitejs/plugin-react vitest --all`; `npm ls --depth=0`; `npm ls vite --all`; inline `node -e` commands read manifests to check private workspaces and inspect dependency/peer ranges.
- Review: `git diff --stat`; `git diff --check`; `git ls-files --modified --others --exclude-standard`; `rg -n` searches for scope wording in AGENTS.md/docs and fetch/error progress in the project npm log; inline Python read the final 15 log lines; `rg --files --hidden --no-ignore .cache/npm/_logs`.
- Final report-only checks: `npm run format:check` and `git diff --check` after writing/formatting this report.

Official Vite/Vitest/typescript-eslint/ESLint documentation was read through web lookup for compatibility. No dependency-install scripts, npx downloads, global updates, Docker start, live AI calls, financial tests or infrastructure commands were executed.

## Assumptions and remaining concerns

- Fixed demo window selected: 2026-11-26 through 2026-12-25 inclusive. Financial arithmetic, graph traversal, funding allocation and concurrency algorithms are documented only and remain unimplemented.
- Deterministic planner defaults are preferred-capacity first, then remaining hard-safe capacity, stable account ID order; candidate ranking uses funded amount, equal-weight incremental soft reserve consumption, transfer count and canonical tie-break. M1/M2 must prove invariants before any API/UI claims.
- PostgreSQL 17 Debian image, loopback port 5433, public local-only sample credentials and persistent named volume. Configuration passed; image pull, server startup, database readiness and connectivity remain unverified until separately approved. No domain schema exists.
- CI workflow is configured but not run on GitHub. Local equivalents passed. Clean npm ci in a fresh remote environment has not been exercised. The empty web build and smoke test prove tooling only.
- npm reports an existing user-level `python` config warning. It is nonblocking; user configuration was not modified outside the workspace. The available npm 12 upgrade was not installed.
- Live Bedrock model/region, bounded costs, exact input limits and hosting estimate remain later decisions. M5 must include real extraction plus recorded evaluations; mock fallback alone is not completion.
- Scope remains 21–27 hours and C$50 planning ceiling. No new financial features, production security claims or billable infrastructure have been added.
