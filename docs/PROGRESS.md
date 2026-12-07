# Build progress

Updated after each milestone. Requirement IDs refer to `docs/PRD.md`.

## M1 Foundation (branch `m1-foundation`)

Covers A1, A3, plus the full data model and the hard rule tests.

Built:
- Next.js 16 (App Router, TypeScript strict, Tailwind), Drizzle schema for all 13 tables in the PRD data model with the first migration in `db/migrations`.
- `db/index.ts` connects to Neon (postgres-js) or to an embedded PGlite database for local runs and tests.
- Auth.js with Google sign in (identity scopes only, A2) and a test only email sign in that is disabled when `NODE_ENV=production`. Sign in upserts one `users` row per account (A1) and records `signed_up`.
- Settings: time zone, Disconnect Google (revokes the token, removes the connection) and Delete all my data (revokes the token, deletes every row in every user owned table inside one transaction, then signs out) (A3).
- AES-256-GCM helpers for tokens in `lib/crypto.ts`.
- `lib/google` client module with live and fixture implementations; `lib/analytics.ts` writes the `events` audit table and PostHog.
- User scoped read helpers in `db/queries/scoped.ts`.
- `examples/qshala/` holds QShala's two ICPs, quiz hook, follow up cadence and sheet columns as sample data.
- GitHub Actions CI: typecheck, lint, Vitest, Playwright.

Tests: 13 Vitest tests and 1 Playwright flow pass.
- Sign in creates one users row; delete removes every row for that user and leaves other users' rows; a test fails if a new user owned table is not covered by delete.
- Cross user access: user B cannot read user A's leads, messages, ICP or runs.
- Guardrails: no `messages.send` anywhere in code; no fetch of linkedin.com.
- Playwright: sign in, see the workspace, delete all data, the old session is rejected.

Open issues:
- Live Google sign in is untested until the OAuth client exists (see NEEDS-FROM-ATISHAY.md).
