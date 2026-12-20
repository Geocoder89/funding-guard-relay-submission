# Funding Guard

**See the consequences of moving money before making the decision.**

An independent, working decision-support prototype for project-based small businesses, built by Samuel Omoarukhe for Relay's Open Call: Builders and Problem Solvers.

## Start here

- [Product brief](docs/PRODUCT_BRIEF.md) — customer problem, worked example, and product boundaries.
- [Engineering case study](docs/ENGINEERING_CASE_STUDY.md) — design decisions, financial correctness, grounded AI, deployment, and verification.
- [Local development](docs/LOCAL_DEVELOPMENT.md) — reproduce the synthetic workflow and run the test suites without AWS credentials.

The recorded walkthrough is supplied separately with the submission. The hosted evaluation environment uses individually issued invitations; it is not an unrestricted public sandbox.

## About this reviewer edition

This is a history-free source snapshot of the merged December 19, 2026 implementation. The original private repository and its production environment are separate.

The application, financial rules, dependency lockfile, migrations, test suites and ordinary CI checks are retained. Deployment scripts and Terraform are included as engineering references; real account and repository identifiers have been replaced with non-production examples. The privileged release workflow is deliberately omitted. Do not run host operations or provision cloud infrastructure to review this project; follow the loopback-only local development guide instead.

Historical screenshot captures are omitted to protect the original workspace. References to those captures in milestone reports describe historical evidence and may not resolve in this edition; use the submitted walkthrough to see the application in action.

The verification figures below refer to the reconciled private source, before the publication-only substitutions and exclusions. The sanitized copy has not inherited those test results; reviewers can run the retained suites independently.

## Why this matters

A business can have enough cash in aggregate and still be unable to meet one project's commitments. Funding Guard explores what an operator should know before moving funds between project accounts: which obligations remain covered, which dependencies may be affected, and whether another funding plan avoids the same risks.

The product separates settled cash from expected receipts, evaluates transfers against recorded obligations and movement rules, compares eligible funding options, and shows the potential ripple through project milestones. Supplier evidence is independently reviewed before changing verified financial facts. AI assists extraction and prioritization, while deterministic rules remain authoritative.

## A worked example

The synthetic portfolio begins with $23,000 in settled cash and $21,000 in verified obligations.

| Project             | Settled cash | Initial obligations | Raw surplus / gap |
| ------------------- | -----------: | ------------------: | ----------------: |
| Kitchen renovation  |      $12,000 |              $8,000 |    $4,000 surplus |
| Bathroom renovation |       $3,000 |              $7,000 |        $4,000 gap |
| Office renovation   |       $8,000 |              $6,000 |    $2,000 surplus |

At snapshot 1, transferring $4,000 from Kitchen to Bathroom is eligible for simulated selection. A supplier update then increases Kitchen's verified outstanding obligation to $10,000. Material unresolved evidence blocks simulated selection until a human verifies or dismisses it.

After confirmation and explicit reassessment at snapshot 3:

| Outcome                         | Original proposal | Ranked funding option |
| ------------------------------- | ----------------: | --------------------: |
| Kitchen to Bathroom             |            $4,000 |                $2,000 |
| Office to Bathroom              |                $0 |                $2,000 |
| Remaining Bathroom gap          |                $0 |                    $0 |
| New obligation shortfall        |            $2,000 |                    $0 |
| Newly exposed expected receipts |           $15,000 |                    $0 |
| Simulated selection             |           Blocked |              Eligible |

The $15,000 is contingent receipt exposure, not a realized loss or a guaranteed delay. It follows recorded dependencies from the Kitchen obligation through a cabinet installation milestone to an expected receipt. The alternative closes the target gap without introducing that new exposure.

Saved assessments retain their original snapshots, and a recorded simulated choice does not move or reserve any cash.

## Architecture

The TypeScript monorepo uses a modular Express API, React/Vite frontend, PostgreSQL/Prisma persistence, shared Zod contracts, and a deterministic domain engine. Vitest and fast-check cover financial behavior and application contracts; a separate PostgreSQL suite verifies persistence and governance.

| Area                 | Responsibility                                                                        |
| -------------------- | ------------------------------------------------------------------------------------- |
| `packages/domain`    | Financial evaluation, dependency traversal, alternative planning                      |
| `packages/contracts` | Shared request, response and validation contracts                                     |
| `apps/api`           | Transactions, evidence review, assessments, workspace access and inference governance |
| `apps/web`           | Portfolio, funding decisions, evidence, history and recovery                          |
| `deploy/`, `infra/`  | Compose, runtime controls, release procedures and Terraform                           |

Amazon Bedrock integration supports optional evidence extraction and grounded explanations. The model cannot independently confirm evidence, calculate authoritative financial outcomes or override eligibility. Hosted inference dispatch is governed by a separate broker, bounded reservations, an accounting ledger and an independent witness.

The deployed prototype uses an ARM64 EC2 host with encrypted storage, PostgreSQL, private ECR images and Nginx TLS termination. Workspace grants and single-use invitations restrict hosted access. This is a deliberately bounded prototype, not a production banking service or a claim of high availability.

## Run locally

With Node.js 24, npm 11 and Docker Compose v2, use the [local development guide](docs/LOCAL_DEVELOPMENT.md) for the complete setup. Default to disabled providers; the guide also describes the offline mock workflow. Neither mode requires AWS credentials.

## Verification

The December 19, 2026 local validation of the reconciled source recorded:

| Suite                 | Test files | Passing tests |
| --------------------- | ---------: | ------------: |
| Standard              |         43 |           960 |
| Disposable PostgreSQL |         10 |           175 |
| Total                 |         53 |         1,135 |

Prisma generation/validation, lint, prospective format checking, type checking, build, compiled API smoke, development Compose validation and deployment static checks also passed. Separately, the earlier deployed minimal proxy passed exact-image rehearsal and its independent vulnerability scan. The source proxy recipe and immutable base pin have since been reconciled; a fresh image build and exact-image runtime acceptance of the revised recipe remain open. The API has documented inherited scan findings. No claim is made that every image is vulnerability-free or that the current repository rebuilds the deployed artifacts byte for byte.

## Design and implementation references

- [Product specification](docs/PRODUCT.md), [domain model](docs/DOMAIN.md) and [requirements](docs/REQUIREMENTS.md).
- [Architecture](docs/ARCHITECTURE.md), [AI design](docs/AI_DESIGN.md) and [implementation plan](docs/IMPLEMENTATION.md).
- [Financial evaluation](docs/M1_REPORT.md), [dependency graph](docs/M2A_REPORT.md), [funding planner](docs/M2B_REPORT.md).
- [Persistence](docs/M3A_REPORT.md), [API integrity](docs/M3B_REPORT.md), [funding workflow](docs/M4B_REPORT.md), [evidence and history](docs/M4C_REPORT.md).
- [Offline extraction](docs/M5A_REPORT.md), [Bedrock adapter](docs/M5B_ADAPTER_REPORT.md), [grounded intelligence](docs/M5C_INTELLIGENCE_V2_LIVE_EVALUATION_REPORT.md), [live evidence-to-decision acceptance](docs/M5D_EVIDENCE_INTELLIGENCE_LIVE_EVALUATION_REPORT.md).

The milestone reports describe historical implementation stages and evidence; the case study summarizes the later hosted prototype. Repository work follows `AGENTS.md`.

## Scope and limitations

Synthetic USD data only; no connection to Relay or real financial accounts, no payments, no cash reservations and no financial advice. The demo uses a fixed November 26–December 25, 2026 business horizon. Funding options are bounded, ranked alternatives, not a globally optimal solver. Customer validation, improved evidence date entry, broader operational resilience and permissioned integrations remain future work.
