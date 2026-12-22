# Needs from Atishay

To put the app online, follow `docs/DEPLOY.md`. It lists every account, key and step.

Keys, accounts and decisions the build cannot make on its own. Nothing here blocks the fixture tested build; each item blocks the step named next to it.

## Accounts and keys

Put each value in `.env.local` (see `.env.example`). Never commit them.

| Needed for | Variable | How to get it |
| --- | --- | --- |
| Running against a real database | `DATABASE_URL` | Create a Neon project, copy the pooled connection string, then run `pnpm db:migrate` |
| Sign in | `AUTH_SECRET` | `openssl rand -base64 32` |
| Sign in and Gmail access | `AUTH_GOOGLE_ID`, `AUTH_GOOGLE_SECRET` | Google Cloud console: create a project, enable the Gmail API and Google Calendar API, configure the OAuth consent screen (External, Testing), add the 5 design partners and the test Gmail account as test users, create a Web application OAuth client with redirect URIs `http://localhost:3000/api/auth/callback/google` and `http://localhost:3000/api/google/callback` (plus the Vercel URL equivalents) |
| Token encryption | `ENCRYPTION_KEY` | `openssl rand -base64 32` |

| Live client discovery, drafting and research (M2 onwards) | `ANTHROPIC_API_KEY` | console.anthropic.com, or run `ant auth login` on the Mac |
| Running on open models through OpenRouter (optional, much cheaper) | `OPENROUTER_API_KEY`, then `LLM_PROVIDER=openrouter` | openrouter.ai/keys; add a few dollars of credit. Put the key in `.env.local` in both `~/sales-outreach-agent` and `~/sales-outreach-agent-demo`. |
| Recording real Gmail fixtures and the M5 acceptance run | A test Gmail account | A Google account added as a test user on the OAuth consent screen, with some client and outreach mail in it |

| Background jobs in production (M4) | `INNGEST_EVENT_KEY`, `INNGEST_SIGNING_KEY` | Create an Inngest app (free tier), copy both keys, and add the Vercel integration so it finds `/api/inngest`. Locally you can run `npx inngest-cli dev` and set `INNGEST_DEV=1` instead. Without them, jobs run in process, which is fine for local use. |
| Email lookup (optional, per user) | Apollo or Hunter API key | Each user pastes their own key in Settings. For the acceptance run, a free Hunter or Apollo account is enough. Without one, only emails found on public pages are used. |

| Admin page (M6) | `ADMIN_EMAILS` | Comma separated emails that may open `/admin`, for example your own. |
| Error tracking (optional) | `SENTRY_DSN` | Create a Sentry Next.js project and copy the DSN. Wiring Sentry in is a small follow up once there is a DSN. |
| Links in the digest (M6) | `AUTH_URL` | Already set for sign in; the digest uses it for its link to the Drafts page, so set it to the deployed URL in production. |

More rows are added below as later milestones need them.

## How to run the M4 live acceptance

1. Fill in `DATABASE_URL`, `AUTH_SECRET`, `AUTH_GOOGLE_ID`, `AUTH_GOOGLE_SECRET`, `ENCRYPTION_KEY` and `ANTHROPIC_API_KEY` in `.env.local`, run `pnpm db:migrate`, then `pnpm dev`.
2. Sign in with the test Gmail account, connect Google, and save an ICP.
3. Run `pnpm tsx --env-file=.env.local scripts/acceptance-m4.ts <that email>`. It does one full run and one run capped at USD 0.05 and prints PASS or FAIL for each check. Note that it uses 2 of the 3 runs allowed per day.

## How to run the M5 live acceptance

After the M4 run, run `pnpm tsx --env-file=.env.local scripts/acceptance-m5.ts <that email>`. It drafts 10 leads, approves one email (this creates one draft in the test Gmail account, which you can delete), and checks that a feedback note changes the next draft. It never sends.

## How to check M6 live

M6 has no live acceptance run in CLAUDE.md. After M5's run: send the Gmail draft it created to an address you control, click Check Gmail now on the home page (the lead moves to Sent), reply from that address, and click it again (the lead moves to Replied). The 9 AM job needs Inngest running (`INNGEST_DEV=1` with `npx inngest-cli dev` locally, or the Vercel integration).

## Decisions to confirm

1. **Embedded Postgres for tests (PGlite, dev dependency only).** CLAUDE.md asks before adding dependencies outside the stack. This Mac has no running Docker or local Postgres, so tests and the Playwright flow run against `@electric-sql/pglite`, which is real Postgres compiled to WebAssembly, in memory. Production still uses Neon through `postgres` (postgres-js) and Drizzle. If you'd rather not have it, the alternative is a Neon branch per CI run, which needs a Neon API key in CI.
2. **Auth.js is version 5 beta** (`next-auth@5.0.0-beta.32`). Auth.js v5 has been in beta for a long time and is what the Auth.js docs recommend for the App Router. The stable v4 does not support the App Router as well.
3. **shadcn/ui.** The UI uses a few small hand written components in `components/ui.tsx` styled the same way, rather than running the shadcn CLI. Easy to swap later.
4. **Sessions are JWT cookies, not database sessions.** This keeps Auth.js out of the schema in the PRD. After Delete all my data the old cookie is rejected because the `users` row no longer exists.
5. **Cost cap per run.** The PRD's USD 2 is a placeholder. At fixture prices one lead costs roughly one Sonnet call with up to 5 web searches. Please confirm the cap after the first live run prints its cost.
6. **Digest (decided 9 Dec 2026).** The digest is on the home page, and Resend is removed. Users can opt in (off by default) to get it by email each morning, sent from their own Gmail to their own address only through `lib/google/self-digest.ts`, using the `gmail.compose` scope the app already has. It is offered once on Home after Gmail connects and can be turned off in Settings. Nothing is sent when there is nothing to report. Live sending needs only the Google OAuth setup above; there is no new key.
7. **What counts as a reply (decided 21 Dec 2026).** Any message from someone else in the outreach thread after the first outreach, except out of office replies. Those pause the lead until the return date, or 7 days if none is given (PRD T6b).
8. **Follow up days (open).** Each delay runs from the previous message, so the defaults land on days 3, 10 and 24. The workshop prompt can also be read as days 3, 7 and 14. Which one is meant?
9. **Google app: Testing, Internal or verified (open).** In Testing, each user reconnects Gmail every 7 days. See "Google limits to plan for" in `docs/DEPLOY.md`.
