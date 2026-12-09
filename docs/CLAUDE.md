# Sales outreach agent: build instructions for Claude Code

This folder holds the spec. The code lives in https://github.com/akshitag012/sales-outreach-agent.

## Read first

- `PRD.md` is the source of truth: scope, requirement IDs, data model, stack, pipeline and milestones. Read its Decisions log before starting.
- `workshop-prompts.md` is the starting text for the files in `/prompts`. It was written for QShala on Microsoft 365. Rewrite it for Google and for any company: replace QShala specifics with values from the user's saved ICP, voice profile and follow up strategy.
- `workshop-leads-columns.csv` is QShala's sheet. Use it only for the sample config and to check the CSV export covers the same information.

## Setup

1. Clone the repo next to this folder (for example `../sales-outreach-agent`) and work there. Copy `PRD.md`, `CLAUDE.md` and `workshop-prompts.md` into `docs/` in the first commit.
2. Put QShala's example configuration (two ICPs, school season, quiz hook, sheet columns) in `examples/qshala/` as seed data, never in application code.

## How to build

- Build milestones M1 to M6 in order. One branch and one pull request per milestone, named `m1-foundation`, `m2-connect-icp` and so on. Each PR description lists the requirement IDs it covers.
- If a previous milestone's PR is not merged yet, branch from it (stacked PRs) instead of waiting.
- A milestone is done only when its acceptance test passes. Run tests with Vitest and one Playwright flow per milestone.
- Mock Google, Anthropic, Apollo and Hunter with recorded fixtures. Only the M4 and M5 acceptance runs call live services.
- When a milestone needs live keys that are missing from `.env.local`, stop, list exactly which keys and accounts are needed in `docs/NEEDS-FROM-ATISHAY.md`, and continue with any later work that does not need them.
- Keep `docs/PROGRESS.md` updated after each milestone: what was built, test results, open issues.

## Hard rules

- No code path sends email. Approving creates a Gmail draft (`drafts.create`). A test greps the codebase for `messages.send` and fails if found. The daily digest is on the home page only; there is no mail provider. Later, optional: email the digest from the user's own Gmail to themselves only, using the `gmail.compose` scope the app already has (no new scope), in one self-addressed module that the no-send guard test explicitly allows. Do not build it unless Atishay asks.
- Never request a linkedin.com page and never automate LinkedIn. LinkedIn leads get the Copy and open button (T6).
- Email lookup goes through one provider interface with Apollo and Hunter adapters, using the user's own key (R8). Never build an email from a pattern.
- Every query filters by `user_id`. Keep the cross user access test passing.
- TypeScript strict mode, Drizzle, the stack in the PRD. Ask before adding a service or dependency outside it.
- Secrets live in environment variables. Commit `.env.example` listing each one.
- Model IDs come from environment variables. Defaults: `claude-sonnet-5-5` and `claude-haiku-5-5`.
- If a requirement conflicts with an API limit, write it in `docs/NEEDS-FROM-ATISHAY.md` and move on rather than working around it.
