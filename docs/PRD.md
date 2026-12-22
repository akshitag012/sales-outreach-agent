# Sales prospecting MVP: PRD and tech spec

7 Dec 2026 · Atishay · updated 7 Dec 2026 with the decisions log below

## Summary

- The MVP is a web app for founders and B2B sales teams of 1 to 5 people. Each run produces 10 researched leads, an outreach draft per lead in the user's voice, and follow up drafts until the lead replies.
- The user moves through 5 stages: connect Google, confirm an ICP that Claude drafts from their own Gmail and Drive, research leads, approve drafts, follow up on a 3 touch sequence.
- Version 1 never sends a message. Approved emails become Gmail drafts, and LinkedIn messages are copied by hand.
- The stack is Next.js with TypeScript on Vercel, Neon Postgres, the Anthropic API with web search, the Gmail API and PostHog.
- Claude Code builds it in 6 milestones, and each milestone has an acceptance test that must pass before the next one starts.
- The pilot is 5 design partners. Targets: a first approved draft within 30 minutes of sign up, and 60% of drafts approved without edits by week 4.

## Users and problem

- The target user is a founder or seller in a B2B team of 1 to 5 people with no SDR, who prospects from Gmail and tracks leads in a Google Sheet.
- The weekly job has three parts: find new companies that fit, reach the right person with a message that sounds like the sender, and follow up until a reply.
- Evidence collected so far:
    - TechSparks Action Labs survey, Oct 2026, 10 responses: 6 wanted research, prioritisation and drafted outreach, 4 wanted follow ups, and 4 asked for approval before anything is sent.
    - QShala session, 2 Dec 2026, 4 participants: the team built this flow as Claude skills and said cold prospecting is where they need the most help.
    - The observation log from the QShala session is empty, so setup time, research accuracy and draft approval rate are still unmeasured.
- Gaps in the skills version that the product closes:
    - Scheduled runs only work while the Claude desktop app is open.
    - Each user ends up with different Sheet columns, so nothing can be compared across users.
    - There is no record of which research claims were wrong or which drafts were edited.

## Scope

### In version 1

- Google sign in with one workspace per user.
- An ICP drafted from 12 months of the user's Gmail and Calendar, which the user corrects and saves.
- A voice profile, either learned from sent mail or written by the user as a hook idea.
- A follow up strategy of 3 steps that the user defines or accepts from defaults.
- Lead research: 10 leads per run with company, stakeholder, email, LinkedIn URL, reason for choosing, sub persona, fit score and sources.
- Drafts: an email when the lead has an email address, a LinkedIn message when it has only a profile.
- An approval queue with approve, edit, reject and feedback. Approving an email creates a Gmail draft.
- Tracking: the app detects sent emails and replies in Gmail and marks leads that need a follow up.
- A daily run and a digest email at 9:00 AM in the user's time zone.
- CSV export of the leads table.

### Out of version 1

- Sending any email or LinkedIn message on the user's behalf.
- LinkedIn automation, scraping or loading LinkedIn pages.
- CRM integrations, team accounts, roles and shared workspaces.
- Proposal generator, voice bots and WhatsApp.
- Billing and a mobile app.

## User flows

Every stage follows one pattern: the app drafts from the user's connected data, shows the evidence, and waits for corrections.

1. Sign up and connect. The user signs in with Google, then grants Gmail and Calendar access on a screen that states what each permission is used for.
2. ICP. The app lists companies the user has done paid work for, with the evidence for each. The user removes any they would not want more of. The app drafts the ICP, asks up to 5 questions about gaps, and the user edits and saves it.
3. Voice and follow up strategy. The app shows the 10 strongest first outreach emails that got a reply, and the user removes any. The user then defines follow ups 1 to 3 or accepts the defaults.
4. Research run. The user clicks Find leads. A progress view shows each lead as it is completed, and 10 leads appear in the table. The user can reject a lead with a reason.
5. Drafts and approval. Each lead has a draft. The user approves, edits, rejects or leaves feedback. Approving an email creates a Gmail draft. A LinkedIn message has a copy button and a Mark as sent button.
6. Follow up. The app checks Gmail once a day. A lead with a sent email and no reply by the due date moves to Follow up needed, and a new draft joins the approval queue. A reply stops the sequence.

## Functional requirements

Each requirement has an ID so tests and pull requests can cite it.

### Account and connections

- A1. Google OAuth sign in creates one workspace per user.
- A2. Scopes are requested in two steps: identity at sign in, then Gmail and Calendar on the connect screen.
- A3. OAuth tokens are encrypted at rest. Settings has Disconnect Google and Delete all my data, and deletion removes every row for that user.

### ICP

- I1. Client discovery searches the last 12 months of Gmail and Calendar for proposals, invoices, signed documents and repeat meetings. It returns company, evidence type and a link to the message or event.
- I2. The user can remove companies from the client list before the ICP is drafted.
- I3. The ICP has six sections: who we sell to, more like this (up to 50 clients), why now signals, who to contact (job titles plus sub personas and what each cares about), exclusions, and a fit score rule from 1 to 5.
- I4. Every ICP line carries an evidence reference or the label Guess.
- I5. The app asks up to 5 gap questions. If discovery finds fewer than 5 clients, the app shows a questionnaire with the same six sections.
- I6. Saving an edited ICP creates a new version, and research runs record which version they used.
- I7. The ICP page shows the six sections as one readable page. Two ways to correct it: (a) "Show 5 sample companies" names 5 companies the ICP would pick, each with a one line reason, and the user gives each a thumbs up or down with an optional reason (typed or dictated); (b) one "What should change?" box (typed or dictated). Either redrafts the ICP as an unsaved draft that highlights new or changed lines and lists removed ones. Lines that come from feedback carry the evidence "Your feedback"; saving creates a new version (I6). Editing lines one by one stays available as "Edit lines directly".

### Voice and follow up strategy

- V1. Option A finds first outreach emails to external recipients in the last 6 months that got a reply and shows the 10 strongest. With fewer than 5, the app asks the user to paste examples.
- V2. Option B accepts a free text hook idea, for example a 3 question quiz about the lead's organisation.
- V3. The voice profile stores structured notes (opening, length, tone, how the ask is made, phrases to avoid) and up to 10 example emails.
- V5. Every account starts with a written voice, shown on the Voice page to edit: opening, length, tone, ask, phrases to avoid, what the user offers, and the proof a draft may mention. Drafts use it until the user edits it, learns a voice from their emails (V1) or adds a hook (V2). Shared rules on how a message is built sit under every voice (`prompts/voice-foundation.ts`). Feedback notes win over the user's voice, which wins over the shared rules.
- V4. The follow up strategy has 3 steps. Each step has a purpose and a day, counted from the first outreach. Defaults: social proof on day 3, a new value proposition on day 7, top objections on day 14. Each user can change the days and purposes on the Follow ups page. A lead with no reply 7 days after the last follow up is closed.

### Research

- R1. A run produces 10 leads by default, configurable from 5 to 25.
- R2. Each lead has: company, website, stakeholder name, job title, email, LinkedIn URL, reason for choosing with an evidence link and date, sub persona, fit score and sources.
  - The reason holds only what the source reported. What the app concludes from it is kept apart (`leads.reason_guess`), labelled Guess on the lead row, the draft card and the CSV, and never stated as fact in a draft.
  - It also has "About {name}": 2 to 4 lines on the person.
    - Their current role and roughly how long they have held it.
    - Earlier roles or background.
    - Anything public they have said or written recently: talks, interviews, articles quoting them, the company blog.
  - Each line carries a source URL and date from web search results or non-LinkedIn public pages. A line the model inferred is labelled Guess and has no source.
  - The lead row, the draft card and the CSV export show the LinkedIn link and the About lines.
  - The draft writer may use sourced lines, never Guess lines. Sourced lines are stored as evidence, so the quality check (D3) still fails any claim that is not in the evidence.
- R3. A run excludes companies in the more like this list, companies already in the leads table, and domains the user has emailed in the last 90 days.
- R4. An email address is stored only with its source, which is the enrichment provider or a public page. The app never builds an address from a pattern. A blank email is valid.
- R8. Email lookup uses the user's own enrichment key. Apollo and Hunter are supported in version 1, behind one provider interface. With no key, the app uses only emails found on public pages during research.
- R5. Every lead has a LinkedIn profile. After the stakeholder is chosen, a separate lookup searches for their profile, limited to linkedin.com search results.
  - A URL is accepted only when it is a linkedin.com/in/ search result that names the person and shows the company, in its title, its excerpt or a post by the same profile. The result title is stored as its source.
  - If the person has left or cannot be found, the lookup searches for whoever holds the role at the company now, and the lead moves to that person. An email found for the first person is not carried over.
  - Second source: when the user has an Apollo key, the `linkedin_url` Apollo returns with the email lookup, used if search found none.
  - A lead with no profile from either source is dropped, and the run looks for another. A run can therefore finish with fewer leads than asked. Nothing is guessed.
  - The app never requests a linkedin.com page.
- R6. A lead whose evidence is older than 90 days is flagged No recent signal.
- R7. The user can reject a lead with a reason, and the last 20 rejection reasons are passed to the next run.

### Drafting and approval

- D1. A lead with a found email gets an email draft (subject plus body, under 120 words, one ask) and, if it also has a LinkedIn URL, a LinkedIn message under 300 characters. A lead with only a LinkedIn URL gets only the LinkedIn message. The draft card shows the LinkedIn profile link and each message in its own tab, with separate Approve buttons: approving the email creates a Gmail draft, approving the LinkedIn message adds it to Copy and open (T6) with Mark as sent. The user can approve either or both and skip the other. Follow ups (T2) go out on each channel that was sent; a reply on either channel stops both. Every draft signs off with the user's own name and signature from Settings (the full signature on email, the first name on LinkedIn), added by the app rather than the model; the name is filled in from the Google profile on connect when Google has one, and onboarding asks for it when it is empty.
- D2. The draft opens with the reason for choosing the lead, is shaped by the sub persona, and mentions earlier contact if Gmail or Calendar shows any with that company.
- D3. A quality check confirms that the draft is personalised, makes a single ask and contains no claim missing from the lead's evidence. A failing draft is regenerated once, then flagged.
- D4. The approval queue supports approve, edit then approve, reject, and a feedback note.
- D5. Approving an email creates a Gmail draft through the API and stores the draft ID. No code path sends mail.
- D6. The last 20 feedback notes are included in every drafting prompt for that user.
- D7. The app stores the generated text, the approved text and the edit distance between them.

### Tracking and follow up

- T1. A daily sync per user checks whether each Gmail draft was sent and whether the thread has a reply.
- T2. When a follow up is due, the app drafts step 1, 2 or 3 according to the strategy, referring to the first email. Follow ups go through the same approval queue.
- T3. A reply sets the lead to Replied and stops the sequence. No reply after step 3 sets the lead to Closed.
- T6b. An out of office reply is not a reply. The lead stays in the sequence, shows Out of office with the return date, and gets no draft, approval or follow up on any channel before that day. With no date in the message the app waits 7 days. The user can change the date or end the pause.
- T4. LinkedIn messages are tracked by the Mark as sent and Mark as replied buttons.
- T6. A LinkedIn lead has one Copy and open button: it copies the approved message to the clipboard and opens the LinkedIn URL in a new tab. The user pastes and sends. The app never automates LinkedIn.
- T5. The home page shows the daily digest: drafts awaiting approval, follow ups due today and replies since yesterday, with the companies behind each count. The app sends no email to anyone else. Users can opt in (off by default) to get the same digest by email each morning: sent from their own Gmail to their own connected address only, using the `gmail.compose` scope the app already has (no new scope, no mail service), from one module (`lib/google/self-digest.ts`) that takes no recipient and refuses any other address. It is offered once on Home after Gmail connects and can be turned off in Settings. Nothing is sent when there is nothing to report.

### Export

- E1. The leads table exports to CSV with every column in R2 plus status and dates.
- E2. The leads table exports to a Google Sheet in the user's own Drive, with the same columns.
  - The app asks for the extra permission (`drive.file`) only on the first export. It covers files the app created and nothing else in the user's Drive.
  - Later exports update the same sheet by replacing its Leads tab. Other tabs are left alone. If the sheet was deleted, a new one is made.
  - The sheet is a copy for reading and sharing. Edits in it do not come back into the app.

## Data model

All tables carry `id`, `user_id`, `created_at` and `updated_at`. Every query filters by `user_id`.

| Table | Key fields | Purpose |
| --- | --- | --- |
| `users` | email, name, time_zone | One row per workspace |
| `google_connections` | scopes, access_token_enc, refresh_token_enc, expires_at | Encrypted OAuth tokens |
| `clients` | company, domain, evidence_type, evidence_ref, kept | Output of client discovery |
| `icp_versions` | version, sections (JSON), is_current | Six ICP sections with evidence references |
| `voice_profiles` | mode (learned or hook), notes (JSON), examples (JSON), hook_text | Voice used for drafting |
| `sequence_steps` | step_number (1 to 3), purpose, delay_days | Follow up strategy |
| `research_runs` | icp_version_id, status, lead_target, cost_usd, started_at, finished_at | One row per run |
| `leads` | run_id, company, website, stakeholder_name, title, email, email_source, linkedin_url, reason, sub_persona, fit_score, outreach_status, last_outreach_at, next_touch_at, rejected_reason | The leads table shown to the user |
| `evidence` | lead_id, url, published_on, quote, kind | Sources behind each lead |
| `messages` | lead_id, channel (email or linkedin), step_number (0 to 3), subject, generated_text, approved_text, edit_distance, status, gmail_draft_id, gmail_thread_id, sent_at | Every draft and its outcome |
| `feedback_notes` | message_id, text | User feedback reused in prompts |
| `llm_calls` | step, model, input_tokens, output_tokens, cost_usd, run_id | Cost and audit trail |
| `events` | type, payload (JSON) | Audit log of user and system actions |

### Lead status values

| Status | Set when | Next status |
| --- | --- | --- |
| not_contacted | Research creates the lead | drafted, rejected |
| drafted | A draft is waiting in the approval queue | approved, rejected |
| approved | A Gmail draft exists, or a LinkedIn message was copied | sent |
| sent | Gmail shows the message as sent, or the user marks it sent | follow_up_needed, replied |
| follow_up_needed | next_touch_at has passed with no reply | drafted |
| replied | A reply is found, or the user marks it replied | none |
| closed | Step 3 was sent and its delay passed with no reply | none |
| rejected | The user rejects the lead | none |

## Architecture and stack

Component map (the original doc shows this as a diagram):

- Web app (Next.js UI in the browser) calls the App server.
- App server (Next.js on Vercel) reads and writes Postgres and starts jobs in the Job runner.
- Postgres (Neon) holds all app data.
- Job runner (Inngest, with a daily cron) writes results to Postgres and calls four external services:
    - Anthropic API for LLM calls and web search
    - Google APIs for Gmail and Calendar
    - Enrichment provider (Apollo) for email lookup

The app server handles sign in, pages and short reads and writes. Research, drafting and Gmail sync run in the job runner, which writes results to Postgres for the web app to poll.

- Web app and API: Next.js with the App Router, TypeScript, Tailwind and shadcn/ui, deployed on Vercel.
- Database: Neon Postgres with Drizzle for schema and migrations.
- Auth: Auth.js with the Google provider.
- Jobs: Inngest runs research, drafting and sync. A scheduled function starts each user's daily run at 9:00 AM in their time zone. Any step that can take more than 10 seconds runs as a job.
- Progress: the run page polls run status every 3 seconds.
- LLM: one provider interface in `/lib/llm` with two adapters: Anthropic (the TypeScript SDK) and OpenRouter (its OpenAI-compatible Chat Completions API over fetch). The provider and model are chosen per pipeline step by environment variables. Every step keeps the Zod check, the one retry and the per-call log of tokens and cost.
- Analytics and errors: PostHog and Sentry.
- Repo layout: `/app` for pages and routes, `/jobs` for Inngest functions, `/lib/google`, `/lib/llm` and `/lib/enrichment` for external clients, `/prompts`, `/db`, `/tests`.

## Agent pipeline

Seven LLM steps and one Gmail sync job make up the pipeline. Starting prompt text for the ICP, research, voice, drafting and follow up steps is in `workshop-prompts.md`, delivered alongside this file.

| Step | Model | Inputs | Output | Guardrails |
| --- | --- | --- | --- | --- |
| 1. Client discovery | Sonnet | Gmail and Calendar search results for the last 12 months (headers and snippets) | List of clients with evidence type and reference | Reads snippets only, stores no message bodies |
| 2. ICP draft | Sonnet | Kept clients, answers to gap questions | Six ICP sections as JSON, each line with evidence or Guess | Every line must cite a client row or be labelled Guess |
| 3. Voice profile | Sonnet | Up to 10 sent outreach emails the user kept | Structured voice notes | Stores only the emails the user kept |
| 4. Lead research | Sonnet with web search | Current ICP, exclusion lists, rejection reasons | Leads with stakeholder, reason, sub persona, fit score and evidence | Each claim needs a URL and date, no linkedin.com fetches, stops at the cost cap |
| 5. Draft writer | Sonnet | Lead, evidence, voice profile, feedback notes, prior contact | Email or LinkedIn message | Word and character limits from D1, one ask |
| 6. Quality check | Haiku | Draft plus the lead's evidence | Pass or fail with reasons | Fails any claim absent from the evidence |
| 7. Follow up writer | Sonnet | First email, step purpose, voice profile, thread so far | Follow up draft for step 1, 2 or 3 | Refers to the first email, adds one new point |
| 8. Gmail sync | No LLM | Draft IDs and thread IDs | Sent and replied flags | Read only calls |

- Model IDs are environment variables. Defaults: `claude-sonnet-5-5` for Sonnet steps and `claude-haiku-5-5` for the quality check.
- Every LLM step returns JSON validated against a Zod schema. An invalid response is retried once, then the item is marked failed and shown to the user.
- Prompts live in `/prompts` as versioned files, and each `llm_calls` row records the prompt version.
- Lead research runs one lead at a time so the progress view can update and a failure costs one lead.
- Email lookup happens after step 4 through the enrichment provider interface, outside the LLM.

## Integrations

| Service | Used for | Access | Notes |
| --- | --- | --- | --- |
| Google sign in | Identity | `openid`, `email`, `profile` | Auth.js with the Google provider |
| Gmail API | Client discovery, voice examples, exclusion of emailed domains, sent and reply detection | `gmail.readonly` | Requested on the connect screen |
| Gmail API | Creating drafts; the opt-in digest to the user themselves | `gmail.compose` | `drafts.create` for outreach; `messages.send` only in `lib/google/self-digest.ts`, to the user's own address |
| Google Calendar API | Repeat meetings as client evidence, prior contact | `calendar.readonly` | Requested on the connect screen |
| Anthropic API | All LLM steps and web search (default provider) | API key | Confirm the current web search tool version in the API docs |
| OpenRouter | The same LLM steps on open-weight models, with the `openrouter:web_search` server tool (optional, chosen by `LLM_PROVIDER` or per step) | API key | Server tools are in beta; the search engine (Parallel or Exa) is an environment variable |
| Enrichment provider | Email lookup by name and company | User's own API key, stored encrypted | Apollo and Hunter in version 1, behind one provider interface |
| PostHog | Product analytics | Project key | Event list is in the next section |

- Google Drive is left out of version 1. Gmail and Calendar hold enough client evidence, and each added Google scope lengthens the OAuth review.
- The Gmail scopes are expected to fall in Google's restricted category, which requires app verification and a security assessment before public launch. The pilot plan assumes the 5 design partners can be added as test users on an unverified app.
- All Google and Anthropic calls go through one client module each, so tests can replace them with fixtures.

## Security, privacy, cost and observability

### Security and privacy

- OAuth tokens are encrypted with AES 256 GCM using a key from the environment, and tokens never appear in logs.
- The app stores no email bodies except the voice examples the user chose to keep. Client discovery stores company, evidence type and message ID.
- Every database query is scoped by `user_id`, and an automated test confirms that user A cannot read user B's leads, messages or ICP.
- Delete all my data removes every row for the user and revokes the Google token within one request.
- A consent screen before the connect step states what is read, what is stored and what is never done (sending mail). The privacy notice needs a review against India's DPDP Act before the pilot.

### Cost controls

- Each research run has a cost cap, default USD 2. The run estimates the next lead from the calls it has already made, and stops before a lead that could pass the cap. Failed and repeated calls count. No single call is sent if its highest cost is more than what is left; near the cap a call gets fewer searches, or the run stops. A call whose reply is lost counts at its highest cost. The run reports the leads completed.
- Each user is limited to 3 research runs per day.
- `llm_calls` records tokens and cost per step, and the admin page shows cost per lead and cost per approved draft.

### Observability

- PostHog events: `signed_up`, `google_connected`, `icp_saved` (with count of lines the user edited), `voice_saved`, `run_completed`, `lead_rejected`, `draft_approved` (with edited flag and edit distance), `gmail_draft_created`, `message_sent_detected`, `reply_detected`.
- An admin page at `/admin`, restricted to an allow list of emails, shows the pilot metrics per user: minutes from sign up to first approved draft, share of drafts approved without edits, leads rejected with reasons, replies per sent email.
- Sentry captures server and job errors.

## Build milestones

Build in this order. A milestone is done when its acceptance test passes in CI.

| # | Milestone | Builds | Acceptance test |
| --- | --- | --- | --- |
| M1 | Foundation | Repo, schema and migrations, Google sign in, Settings with delete (A1, A3) | A user signs in and a `users` row exists. Delete removes every row for that user. The cross user access test passes. |
| M2 | Connect and ICP | Connect screen, client discovery, ICP editor and versions (A2, I1 to I6) | With a fixture inbox holding 8 client threads, discovery lists at least 6. The saved ICP has evidence or Guess on every line. With an empty inbox the questionnaire appears. |
| M3 | Voice and strategy | Voice options A and B, follow up strategy editor (V1 to V4) | With 12 replied outreach emails in the fixture the app shows 10. With 3 it asks for pasted examples. A strategy with 3 steps saves and reloads. |
| M4 | Research | Research job, progress view, leads table, reject, enrichment interface, CSV export (R1 to R7, E1) | A live run returns 10 leads in under 10 minutes. Every reason has a link that returns HTTP 200. No lead duplicates an excluded company. No email is stored without a source. The run stops at the cost cap. |
| M5 | Drafts and approval | Draft writer, quality check, approval queue, Gmail draft creation, feedback (D1 to D7) | 10 drafts meet the limits in D1. Approving one creates a draft in the test Gmail account addressed to the lead. A search of the codebase finds no call to `messages.send`. A feedback note changes the next draft. |
| M6 | Tracking and digest | Gmail sync, status changes, follow up writer, daily job, digest, admin page (T1 to T5) | In the fixture, a draft marked sent moves the lead to sent. With the clock advanced 3 days, follow up 1 is drafted. A reply moves the lead to replied and no further draft is created. The digest shows the correct three counts. |

### Rules for Claude Code

- Use TypeScript in strict mode, Drizzle for the schema, Vitest for unit tests and Playwright for one flow test per milestone.
- Mock Google and Anthropic in automated tests with recorded fixtures. Only the M4 and M5 acceptance runs call live services.
- Keep secrets in environment variables and commit an `.env.example` listing each one.
- Open one pull request per milestone, with the requirement IDs it covers in the description.
- Ask before adding a service or dependency outside the stack in this document.
- Stop and ask when a requirement conflicts with an API limit, instead of working around it.

## Decisions log

- 17 Dec 2026, model test bench (Atishay's request): a local tool in `scripts/eval` compares Sonnet 5.5, Haiku 5.5 and OpenRouter models on the same ICPs and leads, with blind human review and cost per accepted lead and draft. Mocks by default; paid calls need `--live` and `--max-usd`. It creates no Gmail drafts, adds no dependency and changes no default. Guide: `docs/EVALS.md`.
- 14 Dec 2026, default model mix (Atishay's choice after the live comparison): open models through OpenRouter for client discovery, ICP, research, person profiles and the quality check; Claude for the draft writer and the follow up writer, since those write the text the lead reads. Set by LLM_PROVIDER=openrouter with LLM_PROVIDER_DRAFT_WRITER and LLM_PROVIDER_FOLLOW_UP_WRITER set to anthropic, documented in .env.example. Drafting on Claude adds about USD 0.02 per run of 5 leads.

- 14 Dec 2026, sender name and signature: drafts were signing off with the company name. The app now strips any sign off the model writes and appends the user's own (Settings, prefilled from Google's profile name on connect). Applied in code, so it holds on every provider. Sample accounts: Ananya Rao (portea@) and Kabir Mehta (coaching@), both fictional.

- 7 Dec 2026. The product is generic. QShala is the first example configuration (two ICPs, corporate and schools, the October to March school season, the quiz hook), kept as sample data in `examples/qshala/`, not as code.
- 7 Dec 2026. Email lookup: bring your own Apollo or Hunter key (R8). Cheaper providers such as Icypeas or Prospeo can be added later through the same interface.
- 7 Dec 2026. LinkedIn: no browser automation in the app, including typing unsent drafts, because LinkedIn's User Agreement bans automated messaging and scraping and users would risk their accounts. Version 1 uses Copy and open (T6). An optional personal helper that types drafts in the user's own browser while they watch is a later idea, outside version 1.
- 7 Dec 2026. Build moves to Claude Code in the terminal on Atishay's Mac. Repo: https://github.com/akshitag012/sales-outreach-agent. See `CLAUDE.md` in this folder.
- 8 Dec 2026. Two channels: a lead with an email gets both an email and a LinkedIn draft (D1), and the user approves either or both. Follow ups are tracked per channel. Requested by Atishay after M6.
- 8 Dec 2026. Dictation: a microphone button on free-text boxes uses the browser's built-in Web Speech API (no new service or dependency), default language en-IN, hidden where the browser has no support (Firefox). Chrome sends audio to Google's speech service and Safari to Apple's; the app never receives audio.
- 8 Dec 2026. ICP page: one readable summary plus sample companies with thumbs up or down and a "What should change?" box replace the six box form as the main view (I7). Sample companies are named by the model from the ICP as examples to react to, not researched leads, so they cost one model call and no search.
- 9 Dec 2026. No digest email for now (Atishay). The daily digest lives on the home page only, and Resend is removed. The 9 AM job still syncs Gmail and drafts due follow ups. Later, optional: email the digest from the user's own Gmail to themselves only, using the `gmail.compose` scope the app already has (no new scope), in one self-addressed module that the no-send guard test explicitly allows. Not built.
- 9 Dec 2026. Digest email by opt in (Atishay: "send it to yourself, and they can opt-in or opt-out"). Users can opt in (off by default) to get the same digest by email each morning: sent from their own Gmail to their own connected address only, using the `gmail.compose` scope the app already has (no new scope, no mail service), from one module (`lib/google/self-digest.ts`) that takes no recipient and refuses any other address. It is offered once on Home after Gmail connects and can be turned off in Settings. Nothing is sent when there is nothing to report. This is the one exception to "no code path sends email"; the guard test allows that file only.
- QShala runs Microsoft 365, so it cannot use version 1 until an Outlook connector exists.

- 17 Dec 2026. Past events and guessed offers (Atishay).
  - A test draft said Northbridge Online "has its inauguration on 11 December", six days after it. The app now compares explicit dates with today in code (`lib/timing.ts`): a lead's reason is corrected, a draft is sent back once and then flagged, and the Drafts page checks again on every view.
  - Voice notes can mark the offer or proof as unconfirmed. Drafts leave those out until the user corrects or confirms them on the Voice page.

- 17 Dec 2026. The run cost cap holds (Atishay: "let's set a cap behavior").
  - Two earlier runs with a USD 2 cap cost USD 2.53 and USD 2.12. The run compared the cap with money already spent, then paid for one more whole lead. The cost of failed steps was left out of the total.
  - The run now keeps back the expected cost of the next lead: the most one has cost so far in this run plus 25%, or a first estimate per model until it has three calls to go by.
  - A model call cannot be stopped halfway, so one call that costs far more than any before it can still pass the cap by its own excess.

- 21 Dec 2026. The run cost cap is a hard stop (Atishay's request, closing the gap in the line above).
  - Before each call the app works out the most it could cost: prompt size, reply limit, and per search 30,000 tokens on Claude or 50,000 on OpenRouter. The most seen in live runs was 16,000 and 26,000. If that does not fit in what is left, the call gets fewer searches (at least 4 for a lead) or is not sent.
  - Each call is written to `llm_calls` at its highest cost before it is sent, then corrected. A run's spend is read from that log, so lost replies, crashes and job retries count.
  - What is left: the highest cost rests on search results staying under those sizes. A credit limit on the provider key is the backstop outside the app.

- 14 Dec 2026. LinkedIn URL and person profile.
  - Each lead gets its own profile step: one web search call per stakeholder, up to 4 searches. It finds the LinkedIn URL by name and company match on the search result title, and writes a 2 to 4 line About with sources.
  - Apollo's `linkedin_url` is a second source.
  - The extra step costs one more model call per lead, inside the run's cost cap.
  - LinkedIn pages are still never fetched (R5).

- 14 Dec 2026. OpenRouter and open models, to cut cost per lead.
  - Atishay kept the USD 2 run cap and chose cheaper models instead. A live Claude lead cost about USD 0.45.
  - `LLM_PROVIDER=openrouter` runs every step on open-weight models through OpenRouter, and `LLM_PROVIDER_<STEP>` / `LLM_MODEL_<STEP>` override one step.
  - Defaults, from OpenRouter's live model list on 14 Dec 2026, both supporting tool calls and JSON output:
    - Strong tier (research, person profile, drafting, ICP): `deepseek/deepseek-v4.1-flash`, USD 0.05 per million input tokens and USD 0.48 per million output.
    - Fast tier (quality check, small steps): `qwen/qwen4-35b-a3b`, USD 0.02 input and USD 0.14 output.
  - Web search uses the `openrouter:web_search` server tool with an explicit engine. The default is Parallel (USD 1 to 5 per 1,000 searches); Exa is USD 7 per 1,000.
  - Cost per call is OpenRouter's own `usage.cost`, search included.
  - Evidence rules are unchanged: URLs come only from the search results OpenRouter returns, and no linkedin.com page is fetched.

- 17 Dec 2026. LinkedIn profile required on every lead, and a starting voice (both asked for by Atishay).
  - Cause of missing profiles: the general search engine (Parallel) rarely returns LinkedIn pages, so 3 of 10 leads in the last run had one. The lookup now uses Exa limited to linkedin.com (about USD 0.007 a lookup); with Anthropic, Claude's own search with the same limit on Haiku (about USD 0.012).
  - On the 15 leads saved in the demo, 14 now match, up from 8. Two had the wrong surname in the source article.
  - `scripts/backfill-linkedin.ts` looks up saved leads that have no profile. `scripts/persona-run.ts` runs sample personas end to end on live models, in memory.

- 22 Dec 2026. Follow up days count from the first outreach, defaults 3, 7 and 14 (Atishay: "3,7,14 as default but folks can reset their follow up cadence"). Before this, each delay counted from the previous message, so the defaults fell on days 3, 10 and 24. A follow up sent late still leaves a day before the next one. Saved strategies keep their numbers, which now mean days from the first message.
- 21 Dec 2026. The database holds the data, and a Google Sheet is an optional export (E2). Approved by Atishay.
- 21 Dec 2026. Production rules.
  - One hosted Postgres (Neon) for all users, approved by Atishay. Each row belongs to a user, and every query filters by that user.
  - Only emails or domains in `ALLOWED_EMAILS` may sign in, because every user spends the owner's model credit.
  - The production build stops if a setting is missing or a test setting is on, and applies migrations before it goes live.
  - When Google ends a user's access, every page asks them to reconnect.
- 21 Dec 2026. Sourced and inferred claims are kept apart (R2).
  - The research prompt asks for the reason as reported and the conclusion separately. The app also moves conclusions the model mixes into the reason ("so it likely needs ...") to the guess, by wording.
  - A reason that is only a conclusion is replaced by the quote from its source. With no quote, the lead is dropped.
  - The app checks that a cited page came up in the search and opens. It does not check that the page says what the reason says, so the source link is still worth a click before approving.
- 21 Dec 2026. Out of office (Atishay: "ooo doesn't count as reply, but OOO should be tracked and no further mails till OOO timeline is over").
  - An auto reply is recognised from its headers (Auto-Submitted, X-Autoreply) or its subject ("Automatic reply:", "Out of office"). Text alone is not enough, so a person writing "I'm away next week" still counts as a reply.
  - The return date is read in code, with no model call. "Back on 5 January" resumes on the 5th, "out until 5 January" on the 6th. With several dates, or 05/01 that could be read two ways, the later one is used.
  - The due date does not move. A follow up that fell due during the pause goes to the queue on the day the lead is back.
  - Auto replies saying the person has left the company, and delivery failures in the thread, still stop the sequence as before.
  - The text of an auto reply is read from Gmail for the date and is not stored. The Connect page says so.

## Open questions

- [ ] Google OAuth: confirm that `gmail.readonly` and `gmail.compose` are restricted scopes, that 5 design partners can use the app as test users before verification, and how long refresh tokens last for an unverified app.
- [x] Enrichment: each user brings their own Apollo or Hunter key (decided 7 Dec 2026). Apollo charges 1 credit per email found.
- [ ] Cost cap: USD 2 per run is a placeholder until M4 measures the real cost of 10 leads.
- [ ] LinkedIn message limit: 300 characters is assumed for a connection note and needs checking against the current limit.
- [ ] Privacy: assign an owner for the DPDP review and the privacy notice.
- [ ] Product name and domain, needed for the OAuth consent screen and the digest sender address.
- [ ] Pilot terms: the plan assumes 4 free weeks for 5 design partners.
- [ ] Import: decide whether version 1 should import existing leads from a Google Sheet so workshop participants keep their rows.
