# Deploying to production

The site runs on Vercel, with one Postgres database on Neon shared by all users (every row belongs to a user, and every query filters by that user) and background jobs on Inngest.

## What each account is for

| Account | Cost | Why |
| --- | --- | --- |
| Neon | Free plan: 1 GB of storage and 100 compute hours a month per project | The database |
| Vercel | Pro for business use. The Hobby plan is meant for personal projects | The website |
| Google Cloud | Free | Sign in, Gmail drafts, Calendar, Sheets |
| Inngest | Free plan: 50,000 executions a month | Research runs, drafting, the 9 AM job |
| Anthropic and OpenRouter | Pay per use | The models. Set a monthly limit in each console as a second guard behind the app's cap per run |

## Steps

1. **Neon.** Create a project in AWS US East (N. Virginia), the region Vercel functions use by default. Copy two connection strings: the pooled one is `DATABASE_URL`, the direct one is `DATABASE_URL_UNPOOLED` (used for migrations only).
2. **Google Cloud.** Create a project. Enable the Gmail, Google Calendar and Google Sheets APIs. Set the OAuth consent screen to External and add each pilot user as a test user. Create an OAuth client of type Web application with these redirect URIs, using the public address of the app:
   - `https://<app address>/api/auth/callback/google`
   - `https://<app address>/api/google/callback`
3. **Vercel.** Import the GitHub repository. The first build stops, because the settings are not there yet. Add the environment variables below for Production only, so preview builds never hold the real keys.
4. **Inngest.** Create an app, install its Vercel integration, which adds its two keys, and check that it lists 5 functions after the next deploy. If the project has Vercel Deployment Protection on, Inngest must be let through.
5. **Deploy.** The build checks the settings, applies the migrations, then builds. It stops with a list of what is missing.
6. **Check.** Sign in, connect Gmail, save an ICP, run 5 leads, approve one email, and confirm the draft is in Gmail and nothing was sent.

## Environment variables

| Variable | Value |
| --- | --- |
| `DATABASE_URL` | Neon pooled connection string |
| `DATABASE_URL_UNPOOLED` | Neon direct connection string |
| `AUTH_URL` | Public address, with https |
| `AUTH_SECRET` | `openssl rand -base64 32` |
| `ENCRYPTION_KEY` | `openssl rand -base64 32`. Use a new one, not the local one. Changing it later makes every user reconnect Gmail |
| `AUTH_GOOGLE_ID`, `AUTH_GOOGLE_SECRET` | From the OAuth client |
| `ALLOWED_EMAILS` | Pilot users' emails, or `@company.com` for a whole company, separated by commas |
| `ADMIN_EMAILS` | Who may open `/admin` |
| `ANTHROPIC_API_KEY`, `OPENROUTER_API_KEY` | From each console |
| `LLM_PROVIDER` and the other `LLM_`, `OPENROUTER_` and `ANTHROPIC_MODEL_` settings | As in `.env.example` |
| `INNGEST_EVENT_KEY`, `INNGEST_SIGNING_KEY` | Set by the Inngest integration |

Leave `USE_FIXTURES`, `LIVE_MODEL` and `AUTH_TEST_LOGIN` unset.

## Google limits to plan for

- **While the Google app is in Testing,** only listed test users can connect (100 at most), and Google ends their access after 7 days. The app then shows a Reconnect notice, and the 9 AM job skips Gmail for that user until they reconnect.
- **Publishing the Google app** ends the 7 day limit. Until Google verifies it, users see a warning screen and the 100 user cap stays.
- **Verification** is needed for a public launch. `gmail.readonly` and `gmail.compose` are restricted scopes, and an app that handles that data on a server also needs a yearly security assessment by an approved assessor. Google asks for a home page and a privacy policy too. Neither page exists yet.
- **A Workspace-only app avoids all of this.** If every user is in one Google Workspace, set the consent screen to Internal.

## If something goes wrong

- Roll the site back in Vercel (Deployments, then Promote an earlier one). Migrations only add columns so far, so earlier code still runs on the newer database.
- Neon keeps a short history on the free plan. Take a branch before any migration that changes or removes data.
