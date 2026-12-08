# ECC Agent & Skill Sort — `budget-app`

Tailored classification of your installed global ECC catalog into **DAILY** (actively relevant to this Expo / React Native / TypeScript / Supabase / Google Sheets monorepo) vs **LIBRARY** (keep installed globally, invoke only on demand).

## DAILY (Use Regularly on This Repo)

| Category | Name | Why It Fits `budget-app` |
|---|---|---|
| Skill | `tdd-workflow` | Core red→green workflow for `packages/shared`, `apps/mobile/src/lib`, and `supabase/functions/_shared` under Vitest |
| Skill | `verification-loop` | 6-phase gate (`test:coverage`, `typecheck`, Expo exports, security grep, diff review) before every commit |
| Skill | `browser-qa` | Automated smoke, interaction, overflow, and a11y checks on Expo Web (already caught the nested `<button>` bug) |
| Skill | `production-audit` | Pre-deploy risk checklist before touching live Supabase & Google Sheets |
| Skill | `click-path-audit` | Tracing multi-step UI state (Demo/Supabase mode, offline queue overlay, profile switching) |
| Skill | `conventional-commit-review` | Keeping `main` commit history crisp and uniform |
| Skill | `growth-log` | Capturing non-obvious lessons in `docs/growth-log/` after bugs or architecture calls |
| Skill | `architecture-decision-records` | Recording structural choices in `docs/adr/` |
| Agent | `code-reviewer` | Mandatory diff review after code edits |
| Agent | `typescript-reviewer` / `react-reviewer` | Type safety, React 19 / RN 0.88 hook hygiene, web/native parity |
| Agent | `security-reviewer` | Webhook token hashing, formula-injection safety, RLS & RPC auth checks |
| Agent | `database-reviewer` | Postgres migrations, `SECURITY DEFINER` RPCs, locking, and Supabase RLS |
| Agent | `a11y-architect` | WCAG 2.2 roles, tap targets, contrast across iOS & Web |
| Agent | `doc-updater` | Refreshing `docs/CODEMAPS/*`, `README.md`, and `docs/tasks.md` |

## LIBRARY (On-Demand / Situational)

| Name | When to Pull Off the Shelf |
|---|---|
| `planner` / `architect` / `council` | Major new subsystems (e.g. Supabase Auth login UI, receipt OCR, split expenses, two-way sheet sync) |
| `build-error-resolver` / `react-build-resolver` | Expo SDK upgrades or Metro/bundler failures |
| `code-simplifier` / `refactor-cleaner` | Periodic cleanup when a screen exceeds ~500 lines or after feature churn |
| `e2e-runner` / `e2e-testing` | Adding persistent Playwright CI suites once hosted preview deploys exist |
| `silent-failure-hunter` | Auditing offline queue, Realtime listener, and Edge Function retry paths |
| `unified-memory` | Handing context across different coding agents via `ecc_ecc-memory` |
| `performance-optimizer` | If transaction lists grow past several thousand rows (FlashList / virtualization) |
| `intent-driven-development` / `product-lens` | Scoping post-MVP features |

## SKIP FOR THIS REPO (Unrelated Stacks)
Language-specific reviewers & resolvers for Go, Rust, Python/Django/FastAPI/PyTorch, Java, Kotlin, C++, C#, F#, PHP, Ruby, Swift, Flutter/Dart, Vue, GDScript, HarmonyOS, Bengali, Healthcare, Homelab/Network, SEO/Marketing, and Windows native desktop E2E.
