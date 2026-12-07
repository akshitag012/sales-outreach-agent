# Needs from Atishay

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
| Recording real Gmail fixtures and the M5 acceptance run | A test Gmail account | A Google account added as a test user on the OAuth consent screen, with some client and outreach mail in it |

| Background jobs in production (M4) | `INNGEST_EVENT_KEY`, `INNGEST_SIGNING_KEY` | Create an Inngest app (free tier), copy both keys, and add the Vercel integration so it finds `/api/inngest`. Locally you can run `npx inngest-cli dev` and set `INNGEST_DEV=1` instead. Without them, jobs run in process, which is fine for local use. |
| Email lookup (optional, per user) | Apollo or Hunter API key | Each user pastes their own key in Settings. For the acceptance run, a free Hunter or Apollo account is enough. Without one, only emails found on public pages are used. |

| Daily digest email (M6) | `RESEND_API_KEY`, `DIGEST_FROM_EMAIL` | Create a Resend account, verify a sending domain (or use their test sender for yourself only), create an API key. `DIGEST_FROM_EMAIL` is for example `Outreach agent <digest@yourdomain.com>`. Without them the digest is skipped and everything else runs. |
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
6. **The digest is the one email the app sends, and only to the user themselves.** CLAUDE.md says no code path sends email; the PRD asks for a daily digest through Resend (T5). Outreach is never sent: approving creates a Gmail draft, the Google client has no send method, and the `messages.send` test still passes. The digest goes through Resend's HTTP API to the signed in user's own address only. If you would rather have no outbound mail at all, the digest can stay on the home page only.
7. **What counts as a reply.** Any message in the outreach thread that the user did not send and that is newer than the first outreach, including out of office replies. Filtering auto replies would need reading bodies or headers beyond what we read today.
