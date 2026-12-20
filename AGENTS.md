# Project Funding Guard — repository instructions

## Context and authority

- Read `docs/PRODUCT.md`, `docs/DOMAIN.md`, `docs/REQUIREMENTS.md`, and `docs/ARCHITECTURE.md` before changing affected behavior. Ask for clarification if these conflict; do not silently change financial rules.
- This is a synthetic USD financial decision-support prototype, not a bank, accounting ledger, or production financial advice system. Approval records a simulated choice only; never move real money or connect live accounts.

## Approved scope

- Deliver P0 plus real Amazon Bedrock evidence extraction, discrepancy detection, human verification and AI evaluations. Use mock providers in automated tests. Copilot and receipt-scenario UI are stretch work.
- Retain TypeScript, Express, React/Vite, PostgreSQL, Prisma, Zod, Vitest and fast-check as a modular monolith. Conditional AWS hosting uses ECS/Fargate, RDS, ECR, Terraform and CloudWatch.
- Budget: 21–27 focused hours and C$50 planning ceiling. Read `docs/IMPLEMENTATION.md` before each milestone and `docs/AI_DESIGN.md` before AI work.

## Engineering rules

- TypeScript strict mode. Use integer cents with safe-integer validation and checked arithmetic. No floating-point money calculations.
- The domain engine must be pure and independent of Express, Prisma, React, AWS and LLM SDKs. Pass explicit dates, policies and snapshots; avoid implicit wall-clock time and random ranking.
- Never recommend a plan that violates transfer permissions, mandatory reserves, or creates/worsens unrelated funding gaps. Do not treat expected receipts as settled cash. Report infeasibility and uncertainty explicitly.
- Use a fixed visible demo as-of date and 30-day inclusive horizon (end = start + 29 days). Reserve all recorded open obligations through the horizon, including overdue items. Separate obligation shortfalls from reserve deficiencies; soft reserves are additional to obligations and hard reserves.
- Alternatives cover one destination's baseline gap using direct eligible donors. No chained transfers or spending incoming transfers within the same plan. Use deterministic allocation/ranking; report target residual and pre-existing portfolio gaps separately.
- Material unresolved evidence permits diagnostic simulation but blocks selection. Use canonical typed dependency edges, validate cycles/references and deduplicate affected receipts.
- Preserve evidence and revisions. AI may propose evidence and invoke read-only tools, but cannot confirm evidence, override policy or approve plans. Treat document content as untrusted.
- Approval must atomically validate snapshot freshness and persist the selection. Idempotency keys must not allow different requests to reuse a result silently.
- All decision-relevant writers follow the business-row locking/version protocol; snapshot reads must be coherent. Selection neither moves nor reserves funds and is not cumulative with other selections. Preserve original source, AI output and human corrections.
- Prefer minimal dependencies, narrow interfaces, stable reason codes, focused tests and readable code. Never log secrets or raw sensitive inputs. Synthetic fixtures only.

## Working agreement

- Work on only the requested milestone. Before implementation, identify the affected files, assumptions and tests. Do not expand scope or replace the agreed stack without approval.
- Run relevant tests, lint and type checks; report actual commands and results. Do not claim tests passed when they were not run. Never weaken tests to make failures disappear.
- At handoff, summarize changes, trade-offs, remaining issues and review points. Include a short explanation of important algorithms and failure cases so the human owner can defend them.
- Request approval before installing dependencies or taking actions outside the project workspace. Keep local tool caches inside the workspace where practical.
- M5d.4 authorizes final documentation, offline regression checks and PR preparation on `feat/evidence-intelligence` from `ee6f0d7`. The live evaluation is closed. Preserve all three ledgers and their unused reservations. Stop for final review and PR authorization.
- Do not deploy, provision billable resources, commit, push or modify unrelated files without explicit authorization. Never embed credentials.

## GitHub review workflow

- Main contains reviewed, stable implementation. Significant milestones use dedicated feature branches; M5d uses `feat/evidence-intelligence`.
- Verify branch and working tree before editing; preserve unrelated work. Run all relevant validation before handoff and report actual results.
- Address independent review findings with regression tests where applicable. Never weaken checks to satisfy a review or make failures disappear.
- Do not proceed to subsequent milestones without explicit approval. Do not commit, push, merge or provision infrastructure without explicit authorization.
