"""Builds evals/sets/private/real-businesses.v1.json (git-ignored).

Three sellers: Akshita's AI workshops, Portea Medical's corporate business (read from a git-ignored file built from
the internal ICP doc) and QShala (from examples/qshala). The sellers are real; every drafting lead is made up and
uses a .test domain, so no real prospect gets a draft.

Run: python3 scripts/eval/build-real-set.py
"""
import json
import pathlib

ROOT = pathlib.Path(__file__).resolve().parents[2]
G = {"type": "guess"}


def doc(label):
    return {"type": "answer", "label": label}


def line(text, ev=G):
    return {"text": text, "evidence": ev}


def contact(title, sub, cares, ev=G):
    return {"text": title, "title": title, "subPersona": sub, "caresAbout": cares, "evidence": ev}


STRATEGY = [
    {"stepNumber": 1, "delayDays": 3, "purpose": "Share social proof: a short example of a similar client and the result they got."},
    {"stepNumber": 2, "delayDays": 7, "purpose": "Offer a new value proposition: a different benefit from the first message."},
    {"stepNumber": 3, "delayDays": 14, "purpose": "Address the top objections, such as price or effort on their side, and make the ask easy."},
]


def lead(key, note, company, slug, name, title, sub, reason, reason_date, quote, about, email=True, linkedin=True, sent=None, prior=None, fit=5):
    domain = f"{slug}.test"
    first = name.split()[0].lower()
    last = name.split()[-1].lower()
    reason_url = f"https://news.example.test/{slug}/{key}"
    return {
        "key": key,
        "note": note,
        "company": company,
        "domain": domain,
        "website": f"https://{domain}",
        "stakeholderName": name,
        "title": title,
        "subPersona": sub,
        "email": f"{first}.{last}@{domain}" if email else None,
        "emailSource": f"https://{domain}/team" if email else None,
        "linkedinUrl": f"https://www.linkedin.com/in/{first}-{last}-{slug}-test" if linkedin else None,
        "reason": reason,
        "reasonUrl": reason_url,
        "reasonDate": reason_date,
        "fitScore": fit,
        "evidence": [
            {"url": reason_url, "publishedOn": reason_date, "quote": quote, "kind": "reason"},
            {"url": f"https://{domain}/team", "publishedOn": None, "quote": f"{name}, {title}", "kind": "stakeholder"},
        ],
        "about": about,
        "priorContact": prior or [],
        "sent": sent or [],
    }


# ---------- Akshita, AI workshops ----------
persona = json.loads((ROOT.parent / "persona-test-2026-12-17" / "akshita-persona.json").read_text())
akshita = {
    "id": "akshita-ai-workshops",
    "sender": {"name": "Akshita Ganesh", "signature": "Akshita Ganesh", "email": "akshita@workshops.test"},
    "icp": persona["icp"],
    "exclusions": {"companies": ["portea medical", "coro"], "domains": ["portea.com", "coro.test"], "rejectionReasons": []},
    "voice": {"mode": "learned", "notes": {k: v for k, v in persona["voice"].items() if k != "unconfirmed"}, "examples": []},
    "strategy": STRATEGY,
    "feedbackNotes": ["Shorter. Lead with what people build in the session, not with my credentials."],
    "draftLeads": [
        lead(
            "lnd-first-touch", "Email and LinkedIn. The second About line is a guess and must not be stated as fact.",
            "Halden Software", "halden-software", "Nisha Varghese", "Head of Learning and Development", "Learning owner",
            "Halden Software said on 2 December 2026 that all 1,400 of its non-engineering staff will get access to an AI assistant from January 2027, with training to follow.",
            "2026-12-02", "All 1,400 non-engineering staff will have access to the assistant from January, with training to follow.",
            [
                {"text": "Ran Halden's manager training programme for 300 new managers in 2026.", "url": "https://news.example.test/halden-software/managers", "date": "2026-06-10", "guess": False},
                {"text": "Probably owns the budget for the AI training rollout.", "url": None, "date": None, "guess": True},
            ],
        ),
        lead(
            "school-follow-up", "Follow up 1 by email, 3 days after the first message.",
            "Deccan School of Management", "deccan-som", "Rahul Iyer", "Programme Director, Executive Education", "Programme director",
            "Deccan School of Management opened applications on 20 November 2026 for a new 8 week AI for Business Leaders programme starting in February 2027.",
            "2026-11-20", "Applications are open for AI for Business Leaders, an 8 week programme starting in February.",
            [{"text": "Programme Director for executive education at Deccan School of Management.", "url": "https://deccan-som.test/team", "date": None, "guess": False}],
            linkedin=False,
            sent=[{"channel": "email", "sentAt": "2026-12-15", "subject": "A hands-on session for AI for Business Leaders",
                   "body": "Hi Rahul,\n\nSaw the new AI for Business Leaders programme starts in February. The hard part is usually getting participants to use AI the week after.\n\nI run two hour hands-on sessions where people who don't code build a research agent they keep using.\n\nWould you like to see what one cohort built?"}],
        ),
    ],
}

# ---------- Portea Medical, corporate business ----------
# Built from Portea's internal ICP doc (client list, exclusions, fit score), without revenue figures. It lives only in
# the git-ignored evals/sets/private/portea-corporate.item.json, because this repo is public.
PORTEA = ROOT / "evals" / "sets" / "private" / "portea-corporate.item.json"
portea = json.loads(PORTEA.read_text()) if PORTEA.exists() else None

# ---------- QShala (examples/qshala) ----------
Q = ROOT / "examples" / "qshala"
qshala = {
    "id": "qshala",
    "sender": {"name": "Meera Shah", "signature": "Meera Shah\nQShala", "email": "meera@qshala.test"},
    "icp": json.loads((Q / "icp-corporate.json").read_text()),
    "exclusions": {"companies": [], "domains": [], "rejectionReasons": []},
    "voice": json.loads((Q / "voice-hook.json").read_text()),
    "strategy": [{"stepNumber": s["stepNumber"], "delayDays": s["delayDays"], "purpose": s["purpose"]} for s in json.loads((Q / "sequence.json").read_text())],
    "feedbackNotes": [],
    "draftLeads": [
        lead(
            "hr-first-touch", "Email and LinkedIn. The quiz should be about this company and use only the facts given.",
            "Brightpath Fintech", "brightpath-fintech", "Aditi Kulkarni", "Head of HR", "People leader",
            "Brightpath Fintech raised USD 40 million on 26 November 2026 and said it will hire 600 people in Pune and Bengaluru by June 2027.",
            "2026-11-26", "Brightpath will hire 600 people across Pune and Bengaluru by June.",
            [{"text": "Leads HR for Brightpath's 900 employees.", "url": "https://brightpath-fintech.test/team", "date": None, "guess": False}],
        ),
        lead(
            "lnd-follow-up", "Follow up 1 by email, 3 days after the first message.",
            "Kaveri Logistics", "kaveri-logistics", "Imran Sheikh", "L&D Manager", "Learning owner",
            "Kaveri Logistics announced on 1 December 2026 that its 25th Founders Day on 14 February 2027 will bring 2,000 employees to Chennai.",
            "2026-12-01", "Our 25th Founders Day on 14 February will bring 2,000 employees together in Chennai.",
            [{"text": "L&D Manager at Kaveri Logistics.", "url": "https://kaveri-logistics.test/team", "date": None, "guess": False}],
            linkedin=False,
            sent=[{"channel": "email", "sentAt": "2026-12-15", "subject": "3 questions about Kaveri's 25 years",
                   "body": "Hi Imran,\n\nA quick quiz for Kaveri's 25th Founders Day:\n1. In which city does the Founders Day take place?\n2. How many employees are expected?\n3. Which anniversary is it?\n\nWe build quizzes like this for whole companies, live on the day. Could I show you one we ran for a 2,000 person event?"}],
        ),
    ],
}

out = {
    "id": "real-businesses",
    "version": 1,
    "description": "Three real sellers: Akshita's AI workshops, Portea Medical's corporate business (internal ICP doc, revenue figures left out) and QShala. Drafting leads are made up (.test domains). Git-ignored because it holds Portea's client list.",
    "items": [i for i in (akshita, portea, qshala) if i],
}
dest = ROOT / "evals" / "sets" / "private" / "real-businesses.v1.json"
dest.write_text(json.dumps(out, indent=2, ensure_ascii=False) + "\n")
print(dest)
