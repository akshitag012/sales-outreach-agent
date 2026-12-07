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

More rows are added below as later milestones need them.

## Decisions to confirm

1. **Embedded Postgres for tests (PGlite, dev dependency only).** CLAUDE.md asks before adding dependencies outside the stack. This Mac has no running Docker or local Postgres, so tests and the Playwright flow run against `@electric-sql/pglite`, which is real Postgres compiled to WebAssembly, in memory. Production still uses Neon through `postgres` (postgres-js) and Drizzle. If you'd rather not have it, the alternative is a Neon branch per CI run, which needs a Neon API key in CI.
2. **Auth.js is version 5 beta** (`next-auth@5.0.0-beta.32`). Auth.js v5 has been in beta for a long time and is what the Auth.js docs recommend for the App Router. The stable v4 does not support the App Router as well.
3. **shadcn/ui.** The UI uses a few small hand written components in `components/ui.tsx` styled the same way, rather than running the shadcn CLI. Easy to swap later.
4. **Sessions are JWT cookies, not database sessions.** This keeps Auth.js out of the schema in the PRD. After Delete all my data the old cookie is rejected because the `users` row no longer exists.
