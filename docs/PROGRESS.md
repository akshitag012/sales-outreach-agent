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
- `lib/llm`: the only module that calls the Anthropic SDK. Each step renders a versioned prompt from `/prompts`, validates JSON with Zod, retries once on invalid output, and writes `llm_calls` with tokens, cost and prompt version. Sonnet calls use the server side refusal fallback. A fixture transport stands in for the model in tests.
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

## M4 Research (branch `m4-research`, stacked on M3)

Covers R1 to R8 and E1.

Built:
- Research runs (R1): 10 leads by default, 5 to 25 from Settings, at most 3 runs a day, a saved ICP required. Each run records the ICP version it used.
- The job runs one wave of up to 4 leads per step since 28 Dec 2026, one lead per step before that (Inngest when `INNGEST_EVENT_KEY` or `INNGEST_DEV` is set, otherwise in process after the response), so the progress page at `/runs/[id]` updates as each lead lands and a failure costs one lead.
- Lead research step (R2): Sonnet with web search. Every lead has company, website, stakeholder, title, email, LinkedIn URL, reason with link and date, sub persona, fit score and sources.
- Exclusions (R3): More like this companies, existing leads and domains the user emailed in the last 90 days are passed to the prompt and also enforced in code after the model replies.
- Evidence: every source must be a URL the web search actually returned, and the reason link must return HTTP 200 to a GET before the lead is stored. LinkedIn URLs are never fetched.
- Email (R4, R8): an email from research is kept only if its source URL came from the search results; otherwise the user's Apollo or Hunter key is used through one provider interface; otherwise blank. No pattern guessing.
- LinkedIn (R5): only URLs that appear in search results.
- No recent signal (R6): evidence older than 90 days is flagged.
- Reject with reason (R7): the last 20 reasons go to the next run's prompt.
- Cost cap: default USD 2 per run. The run sets money aside for the next lead and ends as `stopped_cost_cap`, with the leads it has, when that lead could pass the cap (`lib/services/run-budget.ts`). Every model call is logged in `llm_calls` with tokens, web searches and cost.
- Leads table with status, fit score, signal flag and links, and CSV export (E1) with every R2 column plus status and dates.
- `scripts/acceptance-m4.ts` runs the live acceptance checks against a real account.

Tests: 41 Vitest tests and 7 Playwright flows pass, lint and typecheck clean.
- A fixture run returns 10 leads, each with a reason link that the URL checker accepts, sources from search results, and costs logged.
- Leads from excluded companies and recently emailed domains are dropped; dead reason links are dropped; an email whose source was not in the search results is dropped and the enrichment provider is used instead; LinkedIn URLs not in search results are dropped.
- Evidence older than 90 days is flagged No recent signal.
- A run with a tiny cost cap stops as `stopped_cost_cap`.
- Rejection reasons reach the next run's prompt; the 4th run in a day is refused.
- Apollo and Hunter adapters map their responses and send the user's key; the key is stored encrypted.
- CSV export has every R2 column; another user's leads never appear.
- Playwright: start a run, watch progress, see 10 leads, reject one with a reason, download the CSV.

Open issues:
- The live acceptance run (`pnpm tsx scripts/acceptance-m4.ts you@example.com`) has not been run: it needs the keys in NEEDS-FROM-ATISHAY.md.
- The USD 2 cap is still a placeholder until the live run measures the real cost of 10 leads.

## M5 Drafts and approval (branch `m5-drafts-approval`, stacked on M4)

Covers D1 to D7, plus Mark as sent (T4) and Copy and open (T6) for LinkedIn.

Built:
- Draft writer (Sonnet) and quality check (Haiku) in `/prompts`, adapted from the workshop outreach skill and written for any company: the voice comes from the user's learned notes and examples or their hook idea, the offer from their ICP, and the persona's concerns from "who to contact".
- D1: a lead with an email gets an email (subject plus body under 120 words); a lead with only LinkedIn gets a message under 300 characters; a lead with neither is listed under "Could not draft" with the reason. Limits are checked in code before the model check.
- D2: the draft opens with the lead's reason, is shaped by the sub persona, and mentions earlier contact found in Gmail (from or to the lead's domain, 2 years) or Calendar (attendees at the domain, 12 months). Only headers are read.
- D3: a failing draft is rewritten once with the problems found, then flagged with the reasons shown on the card.
- D4: the Drafts page lists drafts waiting for approval with approve, edit then approve, reject (rejects the lead with a reason, R7) and feedback (stores the note and redrafts in the background).
- D5: approving an email calls Gmail `drafts.create` addressed to the lead and stores the draft, message and thread IDs. Nothing is sent. The page links each Gmail draft.
- D6: the last 20 feedback notes go into every drafting prompt.
- D7: generated text, approved text and character edit distance are stored; `draft_approved` records the edited flag and distance, and `gmail_draft_created` is tracked.
- LinkedIn: after approval, Copy and open copies the message and opens the profile in a new tab for the user to paste and send; Mark as sent moves the lead to Sent and schedules follow up 1 from the strategy.
- After every research run, each new lead is drafted automatically (one Inngest step per lead). The Drafts page has a button for undrafted leads and a Try again for failed ones.
- Home checklist gains "Approve your first draft".
- `scripts/acceptance-m5.ts` runs the live acceptance checks.

Tests: 53 Vitest tests and 8 Playwright flows pass, lint and typecheck clean.
- Every contactable lead from a 10 lead run gets a draft within the limits that contains its reason; writer runs on Sonnet and the check on Haiku.
- Prior contact in Gmail is passed to the writer and mentioned; none for other companies.
- Quality failure once leads to a rewrite with the reasons; twice leads to Flagged; an over limit draft is caught in code without a model call; invalid JSON twice marks the lead failed.
- Approving an email creates a Gmail draft in the fixture mailbox addressed to the lead, nothing is sent, and the IDs are stored; edits store the edit distance; a second approval is refused.
- LinkedIn approval does not touch Gmail; Mark as sent sets Sent and follow up 1 three days later.
- A feedback note changes the next draft (no greeting, shorter), and only the newest 20 notes are used.
- Rejecting a draft rejects the lead with the reason. Another user cannot see or act on the drafts.
- The Google client has no send method, and the `messages.send` grep test still passes.
- Playwright: run, 8 drafts appear, approve an email, redraft with feedback, edit and approve a LinkedIn message, Copy and open (LinkedIn blocked in the test browser), Mark as sent, reject.

Open issues:
- The live acceptance run (`pnpm tsx --env-file=.env.local scripts/acceptance-m5.ts you@example.com`) needs the same keys as M4 and a test Gmail account.
- Follow up drafts (steps 1 to 3) and Gmail sent and reply detection come in M6.

## M6 Tracking and digest (branch `m6-tracking-digest`, stacked on M5)

Covers T1 to T5, plus the admin page.

Built:
- Gmail sync (T1), read only: an approved Gmail draft that no longer exists is checked against its thread. A SENT message means the user sent it (lead moves to Sent, follow up 1 is scheduled from the strategy); no SENT message means the user deleted the draft (lead goes back with a note). A message in a sent thread that is not the user's and is newer than the first outreach is a reply.
- Sequences (T2, T3): a Sent lead whose next touch is due moves to Follow up needed, and the follow up writer (Sonnet, new prompt) drafts step 1, 2 or 3 from the strategy's purpose, the earlier messages, the voice and the feedback notes. Follow ups go through the same quality check and approval queue, and an approved email follow up becomes a Gmail draft in the first email's thread with a `Re:` subject. After step 3 and its delay with no reply, the lead closes. A reply sets Replied, removes any pending draft for that lead and stops the sequence.
- LinkedIn (T4): Mark as sent on the Drafts page and Mark as replied on the Leads table. LinkedIn follow ups stay in LinkedIn.
- Daily job: an hourly Inngest cron finds users whose local time is 9 AM and who have not had today's run, then runs Gmail sync, due follow ups, the digest, and (if turned on in Settings) a research run. Settings has a new "Every morning" switch for the research part.
- Digest (T5): drafts awaiting approval, follow ups due today and replies found since yesterday, emailed to the user through Resend (plain text and HTML, links to the Drafts page). The home page shows the same three counts and a Check Gmail now button.
- Admin page `/admin`, only for `ADMIN_EMAILS`: minutes from sign up to first approved draft, share approved without edits, leads rejected with recent reasons, replies per contacted lead, cost per lead, cost per approved draft and total cost.
- Test only route `/api/test/fixtures` (404 unless the test login and fixtures are on outside production) lets the Playwright flow simulate a send, a reply and the clock.

Tests: 64 Vitest tests and 10 Playwright flows pass, lint and typecheck clean.
- A Gmail draft marked sent in the fixture moves the lead to Sent with follow up 1 three days later.
- With the clock 3 days on, follow up 1 is drafted in the same thread, refers to the first email and uses the strategy's step 1 purpose; nothing is drafted on day 1.
- A reply moves the lead to Replied and no further draft is created on later days; a reply while a follow up waits for approval removes it.
- A full sequence runs follow ups 1 to 3 on the 3, 7 and 14 day delays, then closes the lead.
- LinkedIn follow ups stay under 300 characters; Mark as replied stops them.
- A deleted Gmail draft puts the lead back with a note.
- The digest shows the correct three counts and lists, ignores other users, and drops yesterday's replies the next day.
- The scheduler picks a user at 9 AM in Asia/Kolkata, once a day.
- Admin metrics and the ADMIN_EMAILS check.
- Playwright: approve, send in the fixture, Check Gmail now, Sent; 3 days on, follow up drafted and digest subject "8 drafts to approve, 1 follow up due, 0 replies"; reply, Replied, follow up leaves the queue; admin page for admins only.

Open issues:
- The digest is sent with Resend and needs `RESEND_API_KEY` and `DIGEST_FROM_EMAIL`. Without them the daily job runs and records the digest as skipped.
- Sentry is not wired in yet (no DSN); errors are logged to the console and job failures show in Inngest.
- The admin page computes metrics in memory per user, which is fine for the pilot's 5 users.

## Email and LinkedIn drafts, and dictation (branch `both-channels-dictation`, stacked on M6)

Asked for after M6: draft on both channels when we can, and let people speak instead of type.

Built:
- Channel choice: a lead with a found email and a LinkedIn profile gets two drafts, one email and one LinkedIn message. A lead with only a LinkedIn profile gets a LinkedIn draft; a lead with only an email gets an email draft. No email is ever guessed (R8 still holds).
- Drafts page: one card per lead with the person, their email, a link to their LinkedIn profile and the reason. Each channel has its own editor, length counter, Approve, Redraft with feedback, and (when the lead has both) Skip. The user can approve either or both. Rejecting the lead still rejects everything for that lead.
- Follow ups go out on each channel that was actually sent at step 1: send only the email and only the email gets follow ups; send both and both do. A reply on either channel stops both.
- Dictation: a microphone button on the text boxes (drafts, feedback, reject reasons, ICP answers, voice examples, notes, strategy). It uses the browser's own speech recognition (Chrome, Edge, Safari); Firefox shows no button. No new dependency and the app never receives audio; Chrome sends audio to Google's speech service and Safari to Apple's.

Tests: 66 Vitest tests and 10 Playwright flows. New: a lead with both channels gets both drafts; skipping one does not reject the lead and is not redrafted; follow ups follow the channels sent; the digest counts drafts per message.

Open issues:
- Dictation needs microphone permission and an internet connection in Chrome. It is not covered by automated tests (browsers in tests have no microphone).

## ICP page redesign (branch `icp-redesign`, stacked on `both-channels-dictation`)

Covers I7 (new), keeps I3 to I6.

Built:
- The ICP reads as one page: the six sections top to bottom, evidence or Guess on every line, clients in More like this as chips.
- Sample companies: "Show 5 sample companies" asks the model (new `icp_samples` prompt) for 5 companies the ICP would pick, spread across its sectors and signals with at least one borderline case, never an existing client or an earlier sample. Each has a one line reason naming the ICP lines it matches. Thumbs up or down, with an optional reason box that takes dictation.
- "What should change?": one box (with the microphone) for free text. "Redraft ICP" sends the ratings and the text to a new `icp_revise` prompt, which changes only what the feedback calls for.
- The redraft is an unsaved draft. A banner gives the model's summary of the change and how many lines are new, changed or removed since the saved version; changed lines are highlighted and removed ones listed. Save makes a new version; Discard changes goes back. Several rounds of feedback before saving keep highlighting against the saved version.
- Evidence (I4): lines from feedback cite it as "Your feedback". Evidence that points at an unknown client or answer becomes Guess.
- "Edit lines directly" keeps the old line editor for precise edits. The questionnaire for users with fewer than 5 clients is unchanged.
- Migration 0005 adds `samples` and `revision` to `icp_versions`.

Tests: 73 Vitest tests (7 new) and 11 Playwright flows (1 new).

Open issues:
- Sample companies come from the model's own knowledge, so a name can be out of date. The page says they are examples, not leads. Running real research for 5 samples would cost about half a lead run each time.

## Digest on the home page only (branch `digest-home-only`, stacked on `live-model-demo`)

Decided by Atishay on 9 Dec 2026: no digest email for now.

- Removed the Resend mailer, `RESEND_API_KEY` and `DIGEST_FROM_EMAIL`. The app now sends no email of any kind.
- The home page "Today" card shows the three counts and, under them, the follow ups due, the replies since yesterday and the first 5 drafts awaiting approval.
- The 9 AM job still syncs Gmail and drafts due follow ups (and runs research if turned on).
- A new guardrail test fails if a mail provider or digest mailer comes back.
- Later, optional and not built: email the digest from the user's own Gmail to themselves with the existing `gmail.compose` scope, in one module the no-send test allows.

Tests: 74 Vitest tests and 11 Playwright flows.

## Digest email to yourself, opt in (branch `digest-gmail-self`, stacked on `digest-home-only`)

Asked for by Atishay on 9 Dec 2026: "send it to yourself, and they can opt-in or opt-out".

- Settings has "Email me my daily digest", shown only once Gmail is connected, off by default. Home offers it once after Gmail connects (Yes, email me / No thanks).
- At the 9 AM job, if opted in and there is something to report, the home page digest is emailed from the user's Gmail to their own connected address.
- `lib/google/self-digest.ts` is the only code that sends. Its send function takes no recipient. It checks that the live Gmail account matches the stored connection, and refuses any message whose To, Cc or Bcc is not exactly the user's own address. It uses `gmail.compose`, so there is no new scope and no mail service. A failed digest email never stops the daily run.
- The no-send guard test now allows that file and no other.
- In sample-data mode the digest lands in the user's own sample mailbox.
- Migration 0006 adds `users.digest_email_enabled` and `users.digest_email_offered`.

Tests: 81 Vitest tests (7 new) and 12 Playwright flows (1 new). New tests cover: nothing sent when opted out or with nothing to report; one message from and to the user with the home page lists; a refused send when the Gmail account changed; company names cannot add headers and extra To, Cc or Bcc addresses are refused; one user's opt in never sends to another user.

## Fix: ICP buttons looked broken with the live model (branch `icp-progress-fix`, stacked on `digest-gmail-self`)

Reported by Atishay on 14 Dec 2026: "Show 5 sample companies" and "Redraft ICP" were "not working".

- Cause: both worked, but with the live model they take about 5 and 15 seconds, and the page showed nothing meanwhile. The busy state was set inside a React transition, so the "Finding companies..." label and the disabled button only appeared after the call had already finished. Repeat clicks started more paid calls, and an unexpected failure showed no message.
- Fix: the progress line ("Finding 5 companies... about 10 seconds", "Redrafting your ICP... about 20 seconds") and the disabled button appear at once, and repeat clicks are ignored. Errors show next to the button that failed. After a redraft the page scrolls up to the highlighted changes.
- Test: a Playwright flow slows the server by 3 seconds and checks the progress shows within 1 second, only one request is sent, and a failed call shows an error.

Tests: 81 Vitest tests and 13 Playwright flows.

## Demo: two realistic sample accounts (branch `demo-sample-businesses`, stacked on `icp-progress-fix`)

Atishay chose on 14 Dec 2026 to base the demo data on two businesses, as two test accounts.

- `portea@acme.test`: a home healthcare company's B2B book. 9 clients: employers with parent care benefits, an insurer, a TPA, a hospital's post-discharge programme and senior living. Plus 6 first outreach emails that got replies.
- `coaching@acme.test`: an AI coaching and workshop business. 9 clients: corporate L&D and CHRO workshops, business school electives and founder programmes. Plus 5 replied outreach emails.
- The threads are proposals, signed agreements, SOWs, purchase orders and invoices in INR, plus recurring review meetings in Calendar, set in Indian cities.
- Every company and person is made up and on a `.test` domain. A unit test checks this.
- The data lives in `lib/google/sample-businesses.ts`, and the address picks it (`portea...@`, `coaching...@`). `demo@acme.test`, `few...@` and `empty...@` are unchanged.
- The sign-in page lists the sample accounts.
- The ICP, sample companies and lead research come from the live model when `LIVE_MODEL=1`.

Tests: 88 Vitest tests (7 new) and 15 Playwright flows (2 new).

## LinkedIn URL and "About" profile per lead (branch `lead-linkedin-profile`, stacked on `demo-sample-businesses`)

Requested by Atishay on 14 Dec 2026.

- New step `person_profile` (`prompts/person-profile.ts`, `lib/services/person-profile.ts`) runs once each lead's stakeholder is chosen. It is one Sonnet call with up to 4 web searches.
- LinkedIn URL: accepted only when it is a linkedin.com/in/ search result whose title names the person and the company. The title is stored as `linkedin_source`.
  - Apollo's `linkedin_url` is the second source.
  - Otherwise the lead shows "LinkedIn not found".
  - No linkedin.com page is fetched.
- About: 2 to 4 lines, each with a search result URL and date, or labelled Guess. They are stored in `leads.about` (migration 0007).
  - Sourced lines are also stored as stakeholder evidence, for drafting and the quality check.
- Shown on the lead row ("About {name}" expands) and on the draft card. In the CSV export: an `about` column, and `linkedin_url` reads "LinkedIn not found" when the profile ran and found none.
- The draft writer gets the About lines and may use sourced ones only. The research prompt prefers stakeholders with a public footprint.

Tests: 92 Vitest tests (4 new) and 16 Playwright flows (1 new).

## OpenRouter and open models (branch `openrouter-provider`, stacked on `lead-linkedin-profile`)

Requested by Atishay on 14 Dec 2026, instead of raising the USD 2 run cap.

- `lib/anthropic` is now `lib/llm`: one provider interface with two adapters, `anthropic.ts` (SDK) and `openrouter.ts` (Chat Completions over fetch).
- Configuration: `LLM_PROVIDER` picks the provider for every step. `LLM_PROVIDER_<STEP>` and `LLM_MODEL_<STEP>` override a single step.
- Defaults: `deepseek/deepseek-v4.1-flash` for the strong tier and `qwen/qwen4-35b-a3b` for the fast tier. Both were picked from OpenRouter's live list; prices are in the PRD Decisions log.
- Web search uses the `openrouter:web_search` server tool. The engine comes from `OPENROUTER_SEARCH_ENGINE` (default `parallel`).
- Search results are read from the response's citations, never from URLs the model wrote.
- Cost per call is OpenRouter's `usage.cost`.
- `scripts/compare-providers.ts` runs 5 leads per provider on a copy of the demo database and prints cost per lead, the LinkedIn match rate and the drafts.
- Open: the live comparison waits for `OPENROUTER_API_KEY` in `.env.local`. OpenRouter server tools are in beta, so the response shape for search results is read defensively and needs a check on the first live call.

Tests: 97 Vitest tests (5 new) and 16 Playwright flows.

### Live comparison on portea@acme.test (14 Dec 2026, one run each, same ICP and database copy)

| | Open models via OpenRouter (DeepSeek V4.1 Flash, Parallel search) | Claude Sonnet 5.5 |
| --- | --- | --- |
| Leads | 5 of 5 (7 attempts) | 3 of 5, stopped at the USD 2 cap |
| Research cost per lead | USD 0.083 | USD 0.777 |
| Drafting cost, all leads | USD 0.003 | USD 0.023 |
| Time | 656 s | 302 s |
| LinkedIn found | 2 of 5 | 2 of 3 |
| About with a sourced line | 5 of 5 | 3 of 3 |
| Fit scores | 5, 5, 5, 4, 5 | 3, 3, 3 |
| Failed calls (schema, retried) | 6 | 0 |

The open model's leads matched the ICP more closely: a hospital launching home care, a health insurer scaling home care, the Bajaj healthcare venture, a TPA and an insurer adding nursing at home. Claude picked adjacent employers with older signals. Both wrote usable drafts; one Claude draft was flagged by the quality check. This is one run each, so it is a small sample.

## Sender name and signature (branch `sender-signature`, stacked on `openrouter-provider`)

- `users.signature` (migration 0008). Settings has a "Your name and signature" card.
- On Google connect, the name is filled in from the Google profile if empty (`getProfileName`). The sample accounts get Ananya Rao (portea@) and Kabir Mehta (coaching@).
- The home checklist has a step "Add the name your drafts sign off with" until a name is set.
- `lib/signature.ts`: the app strips any sign off the model wrote (closings, the sender's name, the company name) and appends the signature on email, or " - FirstName" on LinkedIn, before the limit and quality checks. Writer prompts now say not to sign off.
- `scripts/set-sample-senders.ts` fills the names in an existing demo database.
- Tests: 102 Vitest tests (4 new) and 17 Playwright flows (1 new).

## Model test bench (local branch `model-test-bench`, stacked on `sender-signature`)

- `scripts/eval`, `evals/` and `docs/EVALS.md`: runner with spend caps, blinded review page, results and CSV. It runs the app's own research and drafting services on an in-memory database.
- App changes: model requests accept an optional abort signal and responses carry an optional finish reason (`lib/llm`). Nothing in the app uses them yet.
- Tests: 123 Vitest tests (21 new) and 18 Playwright flows (1 new), all on mocks.
- Not done: no live run, so no model has been compared yet.

## LinkedIn on every lead, starting voice, sample personas (local branch `voice-linkedin-personas`, stacked on `model-test-bench`)

Covers R5 (changed) and V5 (new). Requested by Atishay on 17 Dec 2026.

- New step `linkedin_lookup` (`prompts/linkedin-lookup.ts`, `lib/services/linkedin-lookup.ts`). It runs before the About profile, so a lead that will be dropped costs less. `OPENROUTER_PEOPLE_ENGINE` overrides its search engine (default `exa`).
- OpenRouter calls retry once when the connection drops.
- Starting voice and shared message rules: `prompts/voice-foundation.ts`. Voice notes gain `offer` and `proof`. No migration is needed.
- `evals/personas/`: sample personas. Personas about real people go in `evals/personas/private/`, which git ignores, as it does `evals/persona-runs/`.
- Cost cap: `lib/services/run-budget.ts` estimates the next lead and the run stops before it when it could pass the cap. `LlmStepError` carries the cost of failed calls, so they count. Retries and the About step are skipped when they do not fit.
- Past events: `lib/timing.ts`, with the Northbridge Online wording as the regression test (`tests/unit/timing.test.ts`). It reads dates with a day in them; "in November" is left to the model check.
- Guessed offers: `unconfirmed` in the voice notes. Sample personas use it; no migration is needed.

### Open feedback from the local preview (Atishay, 17 Dec 2026)

Items 1 and 2 are fixed on `fix-redraft-tab`; 3 and 4 are open.

1. Redraft hides a channel. After "Redraft with feedback" on an email, the card shows only LinkedIn, with no tabs, until a reload. Found by reading the code, not yet reproduced: `addFeedback` marks the old draft `superseded` at once, so the Drafts page has nothing to show for that channel until the new draft is stored. The redraft itself is saved. Suggested fix: keep the channel's tab with a "Writing a new draft" state. Needs a regression test.
2. Simulated Gmail is not labelled. With `USE_FIXTURES=1`, Connect says "Gmail and Calendar are connected" and Drafts says "Email in Gmail drafts", as they would with a real account. Suggested fix: a visible "Simulated Gmail" label whenever fixtures are on.
3. Follow up timing is unclear. Each delay runs from the previous message, so the defaults fall on days 3, 10 and 24 after the first one is sent, provided each follow up is sent the day it is due. This matches V4 and the full sequence test in `tests/unit/m6-tracking.test.ts`. The summary "after 3 days, after 7, after 14" can be read as days 3, 7 and 14, and so can the original workshop prompt. Atishay to confirm the intended schedule.
4. Warnings do not block approval. A draft with a passed date or a guessed offer can still be approved unchanged, so a person must read the warnings.

Working as expected: approving an email left the lead's LinkedIn draft in the queue, and the "Email in Gmail drafts" status survived a reload.

## Redraft keeps the Email tab, and a Simulated Gmail label (branch `fix-redraft-tab`, stacked on `voice-linkedin-personas`)

Covers D4 and items 1 and 2 of the local preview feedback.

- While a draft is rewritten, its tab stays, shows "Writing a new draft..." with the old text, and is replaced without a reload. If the redraft fails, the tab shows the error and Try again.
- Redrafting a single-channel follow up used to lose it: the lead fell back to step 0 and nothing was written. It now writes the follow up again.
- Feedback on a second channel while the first is being written keeps its own request. A lead rejected, or that replied, during writing gets no new draft and keeps its status.
- With `USE_FIXTURES=1`, every page shows "Simulated Gmail", Connect says the data is not the user's account, and the Drafts page says "Simulated Gmail draft" and hides the Gmail link.
- Tests: 157 Vitest tests (5 new, `tests/unit/redraft.test.ts`) and 20 Playwright flows (1 new, `tests/e2e/redraft-tab.spec.ts`).

## The cost cap is a hard stop (branch `hard-cost-cap`, stacked on `fix-redraft-tab`)

Covers the cost controls in the PRD. Rules are in the PRD Decisions log, 21 Dec 2026.

- `ceilingUsd` (`lib/llm/pricing.ts`) gives a call's highest cost. `runStep` checks it against what is left before every request, first try and retry.
- `llm_calls` rows are written before the call and settled after it. `research_runs.cost_usd` is the sum of those rows.
- Fixed on the way: a paused Claude search turn restarted its search allowance, so one call could search up to 6 times its limit. Refused and paused calls were recorded as free.
- Effect: a run on Claude may end a lead earlier than before, because the last call must fit at its highest cost. Runs on the open model mix are far from the cap (USD 1.47 for 10 leads on 14 Dec).
- Tests: `tests/unit/cost-cap.test.ts` (8 new). They bill every call at its highest cost after a cheap start, drop connections, and kill a job during a call; the cap holds each time. No live run was made.

## Out of office replies (branch `out-of-office`, stacked on `hard-cost-cap`)

Covers T6b (new) and changes T1 to T3 and T5. Rules are in the PRD Decisions log, 21 Dec 2026.

- `lib/ooo.ts` spots auto replies and reads the return date. Gmail sync also searches for auto replies outside the outreach thread, because their subject differs ("Automatic reply: ...").
- While a lead is away: no follow up is drafted, waiting drafts move to "Paused: out of office", approving is refused, and anything already in Gmail drafts or the LinkedIn list is marked "do not send yet". The app cannot stop a draft the user sends from Gmail.
- Leads shows the return date, with Save date and End pause. Home and the digest list who is away. The CSV gains `out_of_office_until`.
- Migration 0009 adds `leads.ooo_until`, `ooo_stated` and `ooo_seen_at`.
- Date reading covers English messages. Other languages are recognised by header or a few subjects, and wait 7 days.
- Tests: 212 Vitest tests (47 new) and 21 Playwright flows (1 new).

## Sourced and inferred claims (branch `sourced-claims`, stacked on `out-of-office`)

Covers R2 and D3. Rules are in the PRD Decisions log, 21 Dec 2026.

- `lib/claims.ts` splits a reason into what was reported and what was concluded. Leads stored earlier are split when shown or drafted.
- The draft writer uses the guess for its angle only. The quality check gets the list of guesses and fails a draft that states one as fact.
- Fixed on the way: when a reason had no quoted source, the app stored the model's own sentence as the quote, which made it look supported.
- Migration 0010 adds `leads.reason_guess`. The CSV gains `reason_guess`.
- The split reads English wording, so an unhedged conclusion can still pass as a fact. The prompt change has not been tried on live research, because that costs money.
- Tests: 228 Vitest tests (16 new) and 21 Playwright flows.

## Ready for a production deploy (branch `production-prep`, stacked on `sourced-claims`)

- `docs/DEPLOY.md`: accounts, keys, steps, Google limits, rollback.
- `scripts/vercel-build.ts` checks the settings, applies migrations on the direct database address, then builds. Checked locally: it stops with a list when settings are missing, and the production build succeeds.
- `ALLOWED_EMAILS` limits who may sign in. Removing someone also ends their session.
- When Google ends access (after 7 days for an app in Testing), the app used to go on saying "connected" while syncing failed. It now asks the user to reconnect.
- Security headers on every page, and search engines are told not to index the app.
- Nothing is deployed. No account was created.
- Tests: 250 Vitest tests (22 new).

## Export to a Google Sheet (branch `google-sheet-export`, stacked on `production-prep`)

Covers E2 (new).

- Leads has "Export to my Google Sheet". The first click asks Google for `drive.file`, creates the sheet and fills it. Later clicks update the same sheet.
- Every value is written as text, so nothing from research can run as a formula.
- Migration 0011 adds `google_connections.leads_sheet_id`.
- The Google project needs the Google Sheets API enabled (`docs/DEPLOY.md`). The live call has been tested only against stubbed replies.
- Tests: 257 Vitest tests (7 new) and 21 Playwright flows (the M4 flow now covers the export).

## Follow up days from the first outreach (branch `follow-up-days`, stacked on `google-sheet-export`)

Covers V4, as decided on 22 Dec 2026.

- Follow ups fall on days 3, 7 and 14 after the first outreach by default. They used to fall on days 3, 10 and 24.
- The Follow ups page says "Days after your first message" and refuses days that do not go up.
- A lead closes 7 days after the last follow up if there is no reply. It used to be 14.

## Model bench: Opus, Kimi, real businesses, automatic judge (branch `eval-opus-fable`)

- `evals/models.json` adds Opus 5.5, Opus 5.6 and Fable 5.2. `lib/llm/pricing.ts` prices Opus 5.6 and Fable 5.2, so the spend cap counts them at their real rate.
- `scripts/eval/build-real-set.py` builds `evals/sets/private/real-businesses.v1.json` (git-ignored, the repo is public): Akshita's AI workshops, Portea corporate from the internal ICP doc without revenue figures, and QShala. Drafting leads are made up on `.test` domains.
- `scripts/eval/judge.ts` scores every lead and draft against a written rubric, blind to the model. Default judge GLM 5.4, which is not in the comparison.

## Baseline voice (branch `baseline-voice`, stacked on `eval-opus-fable`)

Requested by Atishay on 24 Dec 2026: one baseline tone of voice for every outreach type until it is changed.

- `prompts/baseline-voice.ts` (was `voice-foundation.ts`): `BASELINE_VOICE` notes (was `STARTER_VOICE`), the writing rules, a playbook for each outreach type (first email, first LinkedIn message, earlier contact, follow ups 1 to 3, LinkedIn follow up) and the banned words and patterns from the tone-of-voice rules. `BASELINE_VOICE_VERSION` is `baseline-v1` and is part of the draft and follow up writer prompt versions.
- `lib/voice-lint.ts` checks each draft in code before the model's quality check: banned words and the user's own avoid list, dash punctuation, exclamation marks, emojis, bullets or bold, clear "not X but Y" contrasts, more than one question, a question as the subject. Problems go back to the writer for its one rewrite; a draft still failing is flagged.
- What a user saves on the Voice page or gives as feedback still wins over the baseline, field by field.
- Tests: 277 Vitest tests (8 new in `tests/unit/voice-lint.test.ts`); the voice, drafts and redraft Playwright flows pass.
- Open: the baseline lives in code, so changing it for everyone is a code change. The admin version should make it editable there.

### First live comparison on the real-business set (24 Dec 2026)

One lead per business per model (3 per model) and 9 drafts per model. Judge GLM 5.4, rubric judge-v1. Total spend USD 11.72. A first read only: 3 leads per model cannot separate models.

| Model | Leads found | Judge accepted | USD per accepted lead | Drafts accepted | USD per accepted draft |
| --- | --- | --- | --- | --- | --- |
| Opus 5.5 | 2 of 3 | 2 of 2 | 1.54 | 8 of 9 | 0.050 |
| Opus 5.6 | 3 of 3 | 3 of 3 | 1.12 | 7 of 8 | 0.034 |
| Sonnet 5.5 | 1 of 3 | 1 of 1 | 1.45 | 7 of 7 | 0.015 |
| Haiku 5.5 | 3 of 3 | 2 of 3 | 0.34 | 5 of 9 | 0.002 |
| DeepSeek V4.1 Flash | 3 of 3 | 3 of 3 | 0.08 | 6 of 7 | 0.001 |
| DeepSeek V4 Pro | 3 of 3 | 3 of 3 | 0.14 | 0 of 9 written | - |
| Kimi K3.1 Pro | 3 of 3 | 3 of 3 | 0.20 | 7 of 8 | 0.014 |

- Before the baseline voice, about 2 in 9 drafts per model broke a baseline rule (banned word, dash, exclamation mark and so on). With baseline v1, 0 of 42.
- The first baseline made models drop QShala's quiz (one question rule). v1.1 lets a hook win; QShala drafts accepted rose to 2 of 3 for four of five models.
- DeepSeek models can spend the whole drafting budget thinking and return nothing. 4,000 tokens helped (V4 Pro 0 to 4 of 9) but did not fix it.

## User version and admin roles (branch `user-version`, stacked on `baseline-voice`)

Requested by Atishay on 24 Dec 2026: an admin version that sets up each user, and a polished user version for daily leads.

Roles (`lib/roles.ts`)
- Admins (`ADMIN_EMAILS`) get the setup pages, the Users page at `/admin` and a link to the user view. From `/admin` an admin can open any user's workspace to set up their ICP, voice, follow ups and daily runs, or see their user view. A banner shows whose workspace it is.
- Everyone else lands on `/today` and cannot open the setup pages. `SELF_SETUP=1` lets every user set up their own workspace, as before (the Playwright server uses it).
- While an admin works in someone else's workspace, `requireUser()` returns that user as `user` and the admin as `realUser`, so every query still filters by the workspace's user_id. Disconnect Google, Delete all my data and the Gmail search are refused; Gmail connect always uses the signed in person's own session.
- The production check needs `ADMIN_EMAILS` unless `SELF_SETUP=1`.

User view (`app/(user)`, GrowthStory AI design system, website variant, styles in `gs.css`)
- `/today`: the day's leads, each with why now (source and Guess marks), about the person, and the drafts in tabs by channel. Edit and approve (emails go to Gmail drafts), skip a channel, or pick tone chips and a note to rewrite. Counts strip at the top. The page refreshes while drafts are written.
- Lead feedback beside each lead: good fit or not a fit, reason chips and a note. Liked leads and notes go into the next research run (`likedLeads`) next to rejection reasons.
- Warm paths beside each lead: the user's LinkedIn connections at that company (from their own `Connections.csv` export, uploaded on `/warm`), people they have emailed there (Gmail headers, on request), and a box for someone they both know. Saving a name rewrites the waiting drafts to mention that person in one line, never as a referral.
- Edits teach the voice: a draft changed by 15 characters or more before approval is saved as a voice example (source "edited", newest first, at most 10) and used by later drafts in every voice mode.
- Guided LinkedIn send: copy, open profile in a new tab, steps for Connect and Add a note or Message, then "Did you send it?" to mark it sent. "Copy for Claude in Chrome" copies an instruction that stops before Send.
- `/help/linkedin`: sending by hand, and how to use Claude in Chrome in your own browser at your own risk, with LinkedIn's rules and limits. The app itself never requests or automates LinkedIn.
- `/account`: sign off, time zone, Gmail, Delete all my data.

Tests
- 287 Vitest tests (new: `lead-feedback.test.ts`, `roles.test.ts`, production check for admins; delete all covers the connections table).
- 22 Playwright flows pass, including the new `user-view.spec.ts` and the admin opening a user's workspace in `m6-tracking.spec.ts`.

Open
- Before deploying: add `ADMIN_EMAILS` in Vercel (the production check now requires it).
- Out of office leads are hidden from `/today` until they are back; they still show in the setup Drafts page.
- `priorContact` in `lib/services/drafts.ts` calls `domainOf(lead.website)`, which expects an email address. Not changed here.

### Kimi fallback for research steps

- `OPENROUTER_MODEL_FALLBACK` (set to `moonshotai/kimi-k3.1-pro`) answers lead research, LinkedIn lookup, person profile and other strong tier OpenRouter steps when DeepSeek V4.1 Flash errors or is down. OpenRouter tries the models in order and bills only the one that answers; the call log records which model answered.
- The run budget reserves for the dearer of the two models, so a fallback can never push a run over its cap.
- The fast tier (Qwen quality check) has no fallback, and a per-step `LLM_MODEL_<STEP>` turns it off for that step, so eval arms still measure the model they name.
- Choice from the pooled evals: DeepSeek Flash 3 of 3 leads accepted at $0.08 each, Kimi 3 of 3 at $0.20, both fit 4.7 of 5.
- Tests: 288 of 288 pass.

### Cost review: 5 leads a day, weekdays only, no Kimi fallback

- New users default to 5 leads a run (was 10). Migration 0014 moves users still on 10 to 5. The settings range stays 5 to 25.
- The daily research run skips Saturday and Sunday in the user's time zone. Gmail sync, follow ups and the digest still run every day.
- Kimi is no longer the default fallback: `OPENROUTER_MODEL_FALLBACK` is empty in `.env.example` and removed from Vercel. The fallback code stays, so setting the variable turns it back on.
- Expected cost: about $11 a user a month (22 weekdays x 5 leads x $0.08 research + $0.019 a draft), down from about $30.
- Tests: 291 of 291 pass, including `tests/unit/daily-weekdays.test.ts`.

## Outreach AI at its own address, all leads on one page (branch `outreach-ai-leads`)

Requested by Atishay on 28 Dec 2026: the user view as its own version at a separate address, every lead collapsed on one page with details and a verdict inside, emails for a few leads, and no "Sending on LinkedIn" tab.

Address
- The user view moved to `/outreach` (`app/outreach`), with its own sign in page at `/outreach/sign-in`. Someone who is not signed in goes there, not to the setup sign in. Google sign in needs no new redirect address, because it is the same host.
- `/today`, `/warm`, `/account` and `/help/linkedin` redirect to the new addresses. The setup header links to it as "Outreach AI". The only link back to setup is on Account, for people who may set up.
- Connecting Gmail from Outreach AI (`/api/google/connect?for=outreach`) returns there.

All leads on one page (`/outreach`, replaces Today)
- Every lead of any status is one line: company, person, why now, verdict, where it stands. Opening a line shows the sources, About, email, drafts, sent messages, verdict and warm paths. Several can be open, and "Open all" opens the list.
- Five lists with counts: All leads, To do (needs a verdict, or has a draft to review, a LinkedIn message to send or a draft that failed), Good fit, Not a fit, Contacted. An open lead stays on the page when a verdict moves it to another list.
- A lead opened once stays mounted, so text typed into a draft or a reason survives closing the lead, switching tabs and the 8 second refresh.
- The page loads the newest 200 leads plus every older one under To do, says so when some are not shown, and `?all=1` shows the rest.
- "Don't send on ..." can be undone until the lead has been written to. Skipping a follow up on every channel moves the lead to the next follow up, where it used to stop.
- Good fit saves on the click and the reason is optional. Not a fit needs a reason. A verdict can be changed: `lib/services/lead-decision.ts` brings a turned down lead back with its drafts, or its follow up date, and its old reason no longer steers research. A lead that replied or closed keeps that status whatever the verdict.
- A lead marked Not a fit keeps its drafts, but they are left out of the digest and the setup Drafts queue. Deleting its Gmail draft no longer puts it back into outreach.

Emails for leads that have none (`lib/services/lead-email.ts`)
- "Find email" (`/api/leads/find-email`, a route so a search does not hold up the other buttons) asks the user's Apollo or Hunter key first, then runs one web search step (`prompts/email-lookup.ts`). The address is shown only if the search returned the page, the page prints the whole address (as the app or the search engine reads it), and the address or page belongs to the company. Contact databases and LinkedIn never count. An address without the person's name in it is marked as possibly shared.
- Nothing is saved until the user picks "Use this email". They can also type one in (`email_source` is then "user"). Saving an address writes the missing email draft, unless the lead is already at a follow up on LinkedIn.
- Page checks follow redirects one at a time, so a LinkedIn page or a private address is never requested. The evidence link check uses the same code.
- Limits: 10 searches that cost something a day per user, at most USD 0.30 each. A live check on 28 Dec 2026 with DeepSeek V4.1 Flash cost USD 0.011 to 0.018 a search. `LLM_PROVIDER_EMAIL_LOOKUP` and `LLM_MODEL_EMAIL_LOOKUP` work like every other step.

LinkedIn
- "Sending on LinkedIn" is out of the menu and nothing links to it. The page still works at `/outreach/help/linkedin`.
- After approving, the LinkedIn panel has two buttons: "Copy and open LinkedIn" and "I sent it". The four steps and "Copy for Claude in Chrome" are gone from it.

Checks
- `tests/unit/outreach-leads.test.ts` covers the lists, verdicts, emails, skips and access by another user. `tests/e2e/user-view.spec.ts` walks through the page in a browser.
- A review of the branch before the pull request found 44 points across three passes, some of them the same. The fixes are part of the behaviour described above.

Open, there before this branch
- The daily digest email links to Settings to turn it off, which people who only have Outreach AI cannot open.

## Quick setup, leads matched on the client list, a new closing line (branch `outreach-ai-look`)

Requested by Atishay on 28 Dec 2026: a setup of one or two screens that is easy to demo (documents, notes, an email scan if the client is comfortable with it), a reason for each lead that names the client it is like, what each company does, normal type sizes and more colour, and their own closing line in the drafts. The original setup stays at `/setup`, with a small button each way.

Quick setup (`/outreach/start`, `/outreach/profile`)
- Screen 1 takes the company and website, documents, notes and, with Gmail connected, the email scan. None of the three is required. Someone with no profile and no leads is sent here from `/outreach`.
- Word, PowerPoint, Excel, CSV and text files are opened in the browser and only their words are sent (`lib/setup`). A PDF goes up in parts (`/api/setup/documents`) and is read by the model provider (`OPENROUTER_PDF_ENGINE`); its bytes are deleted once it is read. No new dependency.
- The build (`lib/services/quick-setup-build.ts`) reads every source at the same time, then one step writes the client list and the profile. Code checks names and quotes against the text. Notes win over documents, documents over email. With fewer than 3 real companies it adds examples, marked as suggestions.
- Screen 2 shows the client list by relation (working with now, in talks, worked with before, example) and who to look for. A row the user changed or removed stays that way after a new build or email scan. A client is named in a message only when the user ticks it, and never one in talks.
- An admin can make a workspace per client (`lib/services/workspaces.ts`), switch between them in the header, and delete one they made.

Leads
- Research gets the client list and looks for companies like those clients. Up to 4 leads are researched side by side, and each gets its description, its match and its drafts while the search goes on. The cost cap is shared out before each wave.
- `lib/services/client-match.ts` says which client a lead is like and why it suits the user. The client, its relation, figures and claims of past work are checked in code. A changed client list or profile makes the page ask for the comparison again.
- `lib/services/company-profile.ts` says what the company does, from its own website. Lookups and comparisons stop at USD 1 per user per day.
- The page shows the kind of news, the company, the client it is like, the person and the next step on each line. "About" the person is behind a click.
- Without Gmail, drafts are still written, and "Approve and copy" replaces the Gmail draft.

Drafts
- The baseline closing line was "Would love to do a 20 minute discovery call to understand where you are and find ways to work together." (Changed on branch `calmer-leads`, below.) `lib/voice-lint.ts` sends back the stock lines ("Would 20 minutes next week be useful").
- Stored voice notes that equal an earlier baseline word for word use today's. Notes the user wrote or learned are left alone.
- A first message may mention one similar client, without the name unless the user allowed it.
- A LinkedIn note uses the whole closing line when it fits in 300 characters, and the short form when it does not.
- Code checks that a client who may not be named is not named: the full name, or a part of it that gives the client away. Feedback notes, guesses and example emails are no permission.

Without Gmail, and when something fails
- The page asks whether people replied ("They replied"), because the app cannot see it. An email saved in Gmail before Gmail was disconnected is handed back as something to send by hand.
- A search that cannot reach the model ends as failed after 3 broken searches, says so, and does not count towards the 3 searches a day.
- A build keeps the companies of a source it could not read, and the lines and offer the user wrote.
- Clients typed under "More like this" in the original setup are on the list as examples. Migration 0015 adds the new tables and columns, and sets two of the new columns on existing client rows.

Checks (28 Dec 2026)
- 558 unit tests and 24 browser tests. Pages looked at in Chrome at 1280, 820 and 390 pixels wide.
- Two live trials with a made up company, three files and notes, no Gmail, on OpenRouter. In the second, the files were read in 3 s and the list was ready 6 s after Build. The first lead came after 40 s, and all 5 were matched and drafted after 161 s. It cost USD 0.43.
- A review of the branch found 44 points, of which 42 were real. They are fixed, most with a test.

Not tried
- The email scan of the quick setup on a real mailbox, files saved by Microsoft Office, Safari, and the build as an Inngest job on a real server.
- PDFs over 100 pages, and scans over about 45 pages, are refused.

## A softer closing line, and a calmer list of leads (branch `calmer-leads`)

Closing line
- The baseline closing line is "I'd love to spend 20 mins with you learning about your journey and seeing how we can help." The short form for LinkedIn and the follow up line say the same in fewer words.
- The stock line kept showing because drafts keep the text they were written with, and because a draft that used it twice in a row was still shown, with a warning. `lib/closing-line.ts` now replaces it in code, in every new draft.
- Only the stock question itself is replaced, and only in the wordings listed in that file. Everything else in the sentence, the signature, and an invitation in the user's own words stay. Other stock wordings are still sent back to the writer, as before.
- `lib/services/closing-lines.ts` does the same for drafts that wait for review. It runs after the migrations on each production deploy, for every account. Approved and sent messages are never changed. A draft without room for the new line keeps the old one, so nothing that could be approved stops being so.

The closed line of a lead
- 88 pixels high at most widths: the company and what it does, the news and the client it is like, the person and the job title, the next step. A long headline takes a second line.
- The kind of news is a small coloured mark, and its name is in the open lead. Blue is only for what waits for the user. "New" shows only when some leads are new and others are not. The day a lead came in, and how the client stands to the user, are in the open lead.
- The news is a headline of a few words. The step that compares a lead with the client list writes it (`client_match`, 2026-12-28.3). `checkHeadline` drops it when a figure or a name is not in the news, or when it tells a plan as something that happened. `lib/headline.ts` shortens the news itself until then.
- Leads compared before get a headline once, while they wait for a first message. The client they are like does not change. 8 leads cost USD 0.002 and took 11 s.
- What HubSpot, Apollo, Attio, Linear and others do was looked up first: one fact per cell, no sentences in a row, one colour per row, and two line rows of 64 to 72 pixels.

Checks
- A review of the branch found 21 points, of which 20 were real. They are fixed, most with a test.

## The Leads link before the first search (branch `leads-next-step`)

- With a client list and no search yet, the Leads link sent people back to the first setup screen without a word. It now opens the leads page, which says how many companies are on the list and that "Find leads" starts the search. Only a user with nothing at all goes to the first screen (`needsSetup`).
- The first screen shows "The list is ready" with a button to the second screen until a search has run. The build button there says "Build the list again".
- Checks: 559 unit tests and 24 browser tests. The quick setup browser test follows the Leads link between the build and the search.

## Client access by private link (branch `client-link`)

- An admin opens a client's workspace, presses Share, and sets a password. The app makes an address such as `/outreach/c/acme-burgers-k7mqx2vd9h`. The admin sends both to the client. No email is sent by the app, and no account is needed.
- The client sees the leads and drafts of that workspace. They can say which leads fit, change, approve and copy drafts, find an email address and mark messages as sent or answered. They cannot open the setup, the profile, the account page, warm paths, exports, Gmail or any other workspace.
- The link ends by itself once the client signs in with Google: the workspace, and the Gmail they may connect, are theirs then. It also ends when the admin who made it deletes their data. Any admin who has the workspace open can change or end a link.
- `requireOutreach` in `auth.ts` lets such a visitor in. Only the leads page and the actions on a lead use it; a test lists them and fails when another one is added. Everything else keeps `requireUser`.
- The password is stored as a scrypt hash and shown once. 10 wrong passwords in a row lock the link for 15 minutes. A visit lasts 30 days in one browser. A new password, or turning the link off, ends every open visit.
- A client can have 40 drafts a day written again and look for 10 email addresses, because each is a paid call. The first email to a lead that had no address has its own number, 40. The row of the link is locked while the call is counted, so calls sent at the same time cannot get past the number.
- Signing out, or Delete all my data, also ends a visit in that browser.
- Migration 0016 adds the table `client_links`. No new dependency and no new setting.
- Later: sign in by emailed link needs an email sending service. Gmail drafts for a client need their own Google sign in.
- A review found 32 points, of which about 20 were different ones. All are fixed, most with a test.
