# Model test bench

Compares models on the same research and drafting work, with blind human review, and works out the cost of each lead and draft you would accept. It runs on your computer only. The deployed app does not import it.

It uses mocks unless you pass `--live`. It has no way to send email or create a Gmail draft: its Google client can only list the earlier emails written in the eval set, and it works in a throwaway in-memory database, never the app's.

## What gets compared

- **Inputs:** `evals/sets/sample-accounts.v1.json` holds two accounts, portea and coaching. Each has an ICP, exclusions, voice, follow-up strategy and three made-up leads to draft for (a first message, one with earlier email history, one follow up). Every model gets the same ones, and each run stores a copy with its version and hash. To change it, copy the file, raise `version`, and pass `--set`.
- **Models:** `evals/models.json` lists Sonnet 5.5, Haiku 5.5, DeepSeek V4.1 Flash and V4 Pro, Kimi K3.1 Pro and K2.6, and Qwen4 35B, with prices. `mixes` uses different models for research and drafts. `app-default` is whatever your own environment variables select.
- **Quality check:** one model (`qualityCheck` in that file) checks every model's drafts, so the writer is the only thing that changes. It can ask for a rewrite, so it does affect the drafts.

Research and drafting run the app's own code and prompts. Drafts use the fixed leads, not the leads the model found, so every model writes to the same people.

## 1. Practise with mocks (free)

```bash
pnpm tsx scripts/eval/run.ts --models sonnet-5.5,haiku-5.5,kimi-k3.1-pro,deepseek-v4.1-flash
```

```bash
pnpm tsx scripts/eval/review-page.ts latest
```

Mock outputs, costs and times are made up. They only show that the steps work.

## 2. Check the model list (free)

```bash
pnpm tsx scripts/eval/check-models.ts
```

This makes one request to OpenRouter's public model list, with no key. Fix any slug marked NOT LISTED and any price that changed in `evals/models.json`.

## 3. Price the run (free)

```bash
pnpm tsx --env-file=.env.local scripts/eval/run.ts --models sonnet-5.5,haiku-5.5,kimi-k3.1-pro,deepseek-v4.1-flash --items portea --max-leads 1 --max-draft-leads 1 --max-usd 3 --live --dry-run
```

`--dry-run` always wins over `--live`: nothing is called. It prints the planned calls and expected cost, and says if the real run would be refused.

Expected cost for those four models on 17 Dec 2026:

| Run | Outputs per model | Expected total |
| --- | --- | --- |
| Drafts only (`--tracks drafts`) | 8 drafts | $0.15 |
| Small (the command above) | 1 lead, 2 drafts | $1.60 |
| Default | 4 leads, 8 drafts | $4.85 |
| `--max-leads 5` | 10 leads, 8 drafts | $11.54 |

Sonnet research is more than half of each total that includes research. Estimates use token counts from two runs on 14 Dec, so a model that thinks at length can cost several times more. The cap is there for that.

## 4. Run it for real (paid)

Remove `--dry-run`. Keys come from `.env.local` (`ANTHROPIC_API_KEY`, `OPENROUTER_API_KEY`).

```bash
pnpm tsx --env-file=.env.local scripts/eval/run.ts --models sonnet-5.5,haiku-5.5,kimi-k3.1-pro,deepseek-v4.1-flash --items portea --max-leads 1 --max-draft-leads 1 --max-usd 3 --live
```

A live run is refused without `--max-usd`, with a missing key, or when the expected cost is over the cap. While running, a call starts only if money spent, plus money set aside for calls in flight, plus a high estimate for this call fits the cap. One call that costs more than its high estimate can still pass the cap by the difference. Set a spending limit at the provider too if you need a hard stop.

Use `--max-usd-per-model` to stop one expensive model using up the total. Ctrl-C finishes the calls in flight, then saves. `--help` lists every option.

## 5. Review blind

```bash
pnpm tsx scripts/eval/review-page.ts latest
```

Open http://127.0.0.1:3210 and enter your name. Model names, costs, times and automatic scores are hidden, and the order is shuffled for each lead and message.

- **Leads:** fit 1 to 5; do the sources back the claims (yes, partly, no); which of name, title, email with source and LinkedIn are there and look right; accept or reject.
- **Drafts:** accuracy, relevance and tone 1 to 5; accept or reject. Accept means you would send it with small edits at most.

Reviews save as you go. Other people can review on the same computer under their own name, and cannot see each other's scores. Do not open the run's folder or its report by model before everyone has finished.

## 6. Read the results

Choose Results, then Reveal. This closes the run to new reviews. In the terminal:

```bash
pnpm tsx scripts/eval/report.ts latest --unblind
```

Without `--unblind` it prints only cost, speed and errors. Both save `summary.csv`; `--unblind` also saves `reviews.csv`.

- **Cost per accepted lead** is all research spending, including failed attempts, divided by accepted leads. **Cost per accepted draft** is drafting plus quality check spending divided by accepted drafts. "(partial)" means some outputs are not reviewed yet, so the cost is scaled to the reviewed share.
- With several reviewers, more than half must accept. A tie counts as not accepted.
- The range beside each acceptance rate is a 95% interval. With 4 leads, 2 accepted gives 15% to 85%. If two models' ranges overlap a lot, the run has not separated them.
- **Cited URLs in search** is the share of URLs the model cited that appeared in its search results. It does not show that the page supports the claim, which is what the human score is for. **LinkedIn match** means the search result for that URL fits the name and company.
- `>=` before a cost means some calls failed without reporting usage, so the real cost may be higher.

Everything is in `evals/runs/<run-id>/`, which git ignores because live runs contain real people's details: `manifest.json` (settings, models, seed), `calls.jsonl` (model, tokens, cost, latency, errors per call), `outputs.jsonl`, `failures.jsonl`, `traces.jsonl`, `reviews.jsonl`.

## 7. Automatic judge (optional, cheap)

For a first read before anyone reviews by hand:

```bash
pnpm tsx --env-file=.env.local scripts/eval/judge.ts latest --max-usd 2
```

One model that is not in the run (default `z-ai/glm-5.4`, change it with `--judge`) scores every lead for fit, exclusions, whether the evidence backs the reason, and the right contact, and every draft for accuracy, relevance, voice and whether it does its follow up step. It also says accept or reject. It never sees which model wrote what. It costs about USD 0.005 per output. Results go to `judgments.jsonl` and `judge-summary.csv` in the run folder. Running it again skips outputs it has already judged.

The judge is one model with its own taste and cannot open the sources, so treat it as a first read. Make a default switch only after the blind human review agrees.

## Eval sets

- `evals/sets/sample-accounts.v1.json`: two made-up accounts (portea and coaching), committed.
- `evals/sets/private/real-businesses.v1.json`: three real sellers, Akshita's AI workshops, Portea Medical's corporate business and QShala. Git ignores it because the Portea ICP lists real clients (revenue figures are left out). Rebuild it with `python3 scripts/eval/build-real-set.py`. Its drafting leads are made up, on `.test` domains.

## Limits

- One run is a small sample. Repeat it before switching a default, with at least 20 reviewed leads per model if the choice matters.
- It compares models as the app runs them, not at their best settings. The app runs Haiku at low effort and Sonnet at medium, and the prompts were tuned on Claude and DeepSeek.
- Claude and OpenRouter models use different search engines, so a research difference can come from the search.
- Apollo and Hunter are off, so an email appears only if it is on a public page. Contact completeness will be lower than in the app with a key.
- Search results change from hour to hour. Models take turns on each account to limit this.
- Slugs without a date can move to a newer version. `calls.jsonl` records the model that answered, and the report counts calls answered by a different one.
- The Anthropic client retries some network errors itself. Those show up as latency, not as retries.
- Reviewers may recognise a model's style. The run files on disk name the models, so blinding relies on not opening them.
- The coaching ICP was written by hand from the sample inbox, since that account has no saved ICP.
