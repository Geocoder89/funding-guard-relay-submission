# Project Funding Guard — implementation plan

Version 0.1 | Owner-approved scope | November 26, 2026

## Scope and budget

21 focused hours for core, up to 27 including contingency and conditional deployment. Estimates are aggressive, not guarantees. Core = P0 plus real Bedrock extraction, discrepancy detection, human verification and evaluations; mocks support CI. Financial explanations are deterministic. Copilot and receipt-scenario UI are stretch work.

C$50 total cloud/AI planning ceiling, not an enforced provider cap. Provisional envelopes: C$10 inference, C$20 temporary hosting, C$20 exchange/tax/operational contingency. Price actual model/region/runtime before use; drop hosting first if core overruns. No AWS provisioning, commits or pushes without approval. Request approval before installing dependencies or actions outside workspace.

## Milestones

| Milestone               |   Hours | Affected areas                                               | Measurable acceptance                                                                                                                                                                                                                                     |
| ----------------------- | ------: | ------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| M0a: contracts          |       1 | AGENTS.md, docs                                              | Approved money/time/reserve/planner, graph, evidence and concurrency decisions agree; AI contract and delivery gates documented                                                                                                                           |
| M0b: foundation         |       1 | Root tooling, four workspaces, fixtures, Compose, CI, README | Private npm workspaces; strict TS; lint/format/typecheck/Vitest smoke pass; Compose config validates; no financial logic, domain schema, UI features or AI integration                                                                                    |
| M1: evaluator           |       4 | domain, fixtures/tests                                       | R01–R03; exact main amounts, reserve deficiency separate, overflow/date/input/aggregate failures covered; no mutation and conservation properties                                                                                                         |
| M2: planner/graph       |       2 | domain, fixtures/tests                                       | R04–R05; baseline target, direct donors, restricted residual $4k, soft reserve preference, deterministic ordering, invalid graph rejection and receipt deduplication; full candidate revalidation                                                         |
| M3: persistence/API     |       4 | api, contracts, Prisma schema/migrations/tests               | R06–R07 with manual evidence; revisions replace current amount; coherent reads; material evidence invalidates selection; real-PostgreSQL two-connection tests for both race orderings; duplicate requests create one selection; changed payload conflicts |
| M4: UI                  |       3 | web, integration tests                                       | Main flow and restricted case; original source and corrections visible; unresolved evidence blocks selection; target residual and portfolio gaps shown; history never implies movement/reservation                                                        |
| M5: extraction          |       3 | Bedrock/mock adapters, evidence UI, AI fixtures              | R09; live main extraction works; all evaluation categories exercised and actual results recorded; zero safety bypasses; manual/provider-failure fallback; offline mock CI                                                                                 |
| M6: stabilization       |       3 | Tests, README, demo guide                                    | Applicable checks pass; clean setup rehearsed; repeatable short demo; amounts reconcile; limitations and real AI results documented                                                                                                                       |
| Core total              |      21 |                                                              | P0 plus real extraction                                                                                                                                                                                                                                   |
| M7: conditional hosting | Up to 3 | infra and deployment docs                                    | After core and separate approval: priced ECS/Fargate/RDS/ECR/Terraform/CloudWatch plan; HTTPS/restricted access; smoke test, observed costs and verified teardown; stop if prerequisites exceed timebox                                                   |
| Contingency             |       3 | Core fixes                                                   | Resolve failures before adding scope; maximum plan 27 hours                                                                                                                                                                                               |

## Current gate and verification

M5b is closed as a bounded, partially live-validated prototype and is ready for independent PR review. Three of four targeted v4 evaluations passed. The shared-obligation case still failed at M5b closure, and four corpus cases lacked live v4 coverage. The owner concluded evaluation after nine invocations across prompt versions. [Final evaluation and milestone closure](M5B_ADAPTER_REPORT.md#final-evaluation-and-milestone-closure)

**M5c — Grounded Financial Intelligence.** V2 was integrated in Funding decisions and accepted in three owner-operated M5c invocations, two CLI and one browser. M5d later exercised a fourth invocation in the connected workflow. [V2 live evaluation and validation](M5C_INTELLIGENCE_V2_LIVE_EVALUATION_REPORT.md)

**M5d — Evidence Intelligence.** The owner accepted the targeted shared-context recovery and the connected synthetic browser workflow. Live evaluation is closed. Preserve the unused reservations and stop for PR authorization. [M5d live evaluation](M5D_EVIDENCE_INTELLIGENCE_LIVE_EVALUATION_REPORT.md)

**M6 — Stabilization, pending authorization.** Keep mandatory evidence review and selection restrictions prominent under every narrative emphasis. Surface reported and verified balances together. Improve evidence hierarchy, accessibility and responsive layouts. Visualize risk pathways, align plan metrics, reduce repeated figures and scrolling, and disclose technical provenance on demand. Rehearse the development build from a clean checkout, including shared contract compilation, and diagnose the read-only Docker PostgreSQL data mount. Keep the existing isolated native fallback available for regression checks.

## Deferred work

R08 scenarios, R10 copilot, editable policies/graphs, multiple destinations, chained funding, predictive models, live integrations and production identity/multi-tenancy are outside core. No general optimizer or payment-deferral scheduling. Fixed demo dates: 2026-11-26 through 2026-12-25. The offline provider limits and proposed model/region are documented in AI_DESIGN.md. Hosting remains a later milestone decision.
