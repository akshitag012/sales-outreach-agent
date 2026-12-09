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

## M2 Connect and ICP (branch `m2-connect-icp`, stacked on M1)

Covers A2, I1 to I6.

Built:
- Connect screen stating what is read, stored and never done, then a second Google OAuth step for `gmail.readonly`, `gmail.compose` and `calendar.readonly` (A2). Tokens are stored encrypted and refreshed automatically (`lib/google/tokens.ts`).
- `lib/google` live client (Gmail search, message, thread, Calendar events, drafts.create, drafts.get; no send method) and a fixture client with three mailboxes picked by email prefix: default (8 clients, noise, 12 replied outreach emails), `few` (3 clients, 3 outreach emails), `empty`.
- `lib/anthropic`: the only module that calls the Anthropic SDK. Each step renders a versioned prompt from `/prompts`, validates JSON with Zod, retries once on invalid output, and writes `llm_calls` with tokens, cost and prompt version. Sonnet calls use the server side refusal fallback. A fixture transport stands in for the model in tests.
- Client discovery (I1): Gmail search for commercial terms over 12 months plus Calendar events, grouped by external domain (own domain, free mail and notification senders excluded), classified by Sonnet. Only evidence IDs the app actually read are accepted. Stores company, evidence type, message or event ID and a link; no bodies. Runs after the response and the page polls.
- Client review (I2), ICP draft with six sections and evidence or Guess on every line (I3, I4), up to 5 gap questions with redraft from answers, questionnaire when fewer than 5 clients are found (I5), and versioned saves with `icp_saved` recording edited line count (I6).
- Home page setup checklist.

Tests: 22 Vitest tests and 3 Playwright flows pass.
- Fixture inbox with 8 client threads: discovery lists 8 (at least 6 required), excludes the supplier and the personal address.
- Draft and saved ICP have evidence or Guess on every line; unknown client references become Guess; answers become cited evidence; saves create versions 1 and 2 with one current.
- Empty inbox: no clients, drafting is refused, the questionnaire appears (Playwright).
- LLM step retries once on invalid JSON and fails after a second invalid reply; both calls are logged.

Open issues:
- Fixtures are hand written in the Gmail and Calendar API shapes, not recorded from a live account. Recording needs the OAuth client and a test Gmail account (see NEEDS-FROM-ATISHAY.md).
- Discovery runs with `after()` inside the request. It moves to Inngest with the other jobs in M4.

## M3 Voice and follow up strategy (branch `m3-voice-strategy`, stacked on M2)

Covers V1 to V4.

Built:
- Voice option A (V1): finds first emails sent to external, non client, non free mail recipients in the last 6 months, keeps threads where the recipient replied, and ranks by reply speed and closeness to a typical cold email length. Shows the 10 strongest with checkboxes. With fewer than 5 it asks for pasted examples. Bodies are only stored for the examples the user keeps, and kept Gmail IDs are re-read from Gmail and must be the user's own sent mail.
- Voice notes (V3): Sonnet turns kept examples into opening, length, tone, ask and phrases to avoid; the user can edit them. Up to 10 examples stored.
- Voice option B (V2): free text hook idea.
- Follow up strategy (V4): 3 steps with purpose and delay in days after the previous touch; defaults 3, 7 and 14 days; accept defaults or edit.
- Setup checklist and navigation include Voice and Follow ups.

Tests: 30 Vitest tests and 6 Playwright flows pass.
- 12 replied outreach emails in the fixture: the app shows 10; the unanswered email is excluded.
- 3 replied emails: the paste examples box appears (Vitest and Playwright).
- A 3 step strategy saves and reloads with edited values; invalid strategies are rejected.

Open issues: none new.
