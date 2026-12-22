/** The review page. Plain HTML and script with no dependencies; every value is set as text, never as HTML. */
export const PAGE = String.raw`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Blind review</title>
<style>
:root { color-scheme: light; --ink:#1d2329; --soft:#5b6670; --line:#d9dee3; --bg:#f5f6f7; --card:#fff; --accent:#175e54; --bad:#a32b21; }
* { box-sizing: border-box; }
body { margin:0; background:var(--bg); color:var(--ink); font:16px/1.5 system-ui, sans-serif; }
header { position:sticky; top:0; z-index:1; background:var(--card); border-bottom:1px solid var(--line); padding:10px 20px; display:flex; gap:16px; align-items:center; flex-wrap:wrap; }
header h1 { font-size:17px; margin:0; } header nav { margin-left:auto; display:flex; gap:8px; }
main { max-width:1120px; margin:0 auto; padding:20px; }
h2 { font-size:21px; line-height:1.3; margin:0 0 4px; } h3 { font-size:15px; margin:0 0 6px; }
p { margin:0 0 8px; } ul { margin:0 0 8px; padding-left:18px; } a { color:var(--accent); overflow-wrap:anywhere; }
.soft { color:var(--soft); font-size:14px; }
.banner { background:#fff4d6; border:1px solid #e6cf8c; padding:8px 12px; border-radius:6px; margin-bottom:16px; }
.cols { display:grid; grid-template-columns:minmax(0,3fr) minmax(280px,2fr); gap:20px; align-items:start; }
.card { background:var(--card); border:1px solid var(--line); border-radius:8px; padding:16px; margin-bottom:16px; }
.message { white-space:pre-wrap; font-size:17px; }
.given { font-size:14px; } .given summary { cursor:pointer; font-weight:600; }
dl { display:grid; grid-template-columns:110px minmax(0,1fr); gap:4px 12px; margin:0; } dt { color:var(--soft); font-size:14px; } dd { margin:0; overflow-wrap:anywhere; }
fieldset { border:0; padding:0; margin:0 0 14px; } legend { font-weight:600; padding:0; } .choices { display:flex; flex-wrap:wrap; gap:6px; margin-top:4px; }
.choices label { border:1px solid var(--line); border-radius:6px; padding:5px 11px; cursor:pointer; background:#fff; }
.choices label:has(input:checked) { border-color:var(--accent); background:#e4f0ee; }
.choices label:focus-within { outline:2px solid var(--accent); outline-offset:1px; }
input[type=text], textarea { width:100%; font:inherit; padding:7px 9px; border:1px solid #aeb7bf; border-radius:6px; }
button { font:inherit; padding:7px 14px; border-radius:6px; border:1px solid #aeb7bf; background:#fff; color:var(--ink); cursor:pointer; }
button.main { background:var(--accent); border-color:var(--accent); color:#fff; } button:disabled { opacity:.5; cursor:default; }
button:focus-visible, a:focus-visible, textarea:focus-visible, input:focus-visible { outline:2px solid var(--accent); outline-offset:2px; }
.row { display:flex; gap:8px; align-items:center; flex-wrap:wrap; } .error { color:var(--bad); min-height:1.5em; margin:8px 0 0; }
.scroll { overflow-x:auto; } table { border-collapse:collapse; background:#fff; font-size:14px; min-width:100%; font-variant-numeric:tabular-nums; } th,td { text-align:left; padding:7px 10px; border-bottom:1px solid var(--line); white-space:nowrap; }
@media (max-width:800px) { .cols { grid-template-columns:minmax(0,1fr); } main { padding:14px; } }
</style>
</head>
<body>
<header><h1>Blind review</h1><span class="soft" id="progress" role="status"></span><nav><button id="to-review">Review</button><button id="to-results">Results</button></nav></header>
<main id="main"></main>
<script>
"use strict";
const main = document.getElementById("main");
let state = { reviewer: "", groups: [], mine: {}, at: 0, closed: false, mock: false };

function el(tag, attrs, ...children) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === "onclick" || k === "onsubmit") n[k] = v;
    else if (k === "checked" || k === "disabled") n[k] = true;
    else n.setAttribute(k, v);
  }
  for (const c of children.flat()) if (c !== null && c !== undefined && c !== false) n.append(c);
  return n;
}
const render = (...children) => main.replaceChildren(el("div", {}, children.flat()));
const link = (u) => u && /^https?:\/\//.test(u) ? el("a", { href: u, target: "_blank", rel: "noreferrer noopener" }, u) : (u || "not given");
async function api(path, data) {
  const res = await fetch(path, data ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) } : undefined);
  const out = await res.json();
  if (!res.ok) throw new Error(out.error || "Something went wrong");
  return out;
}
const flat = () => state.groups.flatMap((g) => g.items.map((item) => ({ g, item })));
function progress() {
  const all = flat();
  document.getElementById("progress").textContent = all.length ? all.filter((x) => state.mine[x.item.id]).length + " of " + all.length + " reviewed by you" : "";
}

function askName() {
  const input = el("input", { type: "text", id: "reviewer", maxlength: "60", required: "", autocomplete: "name" });
  render(el("form", { class: "card", onsubmit: (e) => { e.preventDefault(); state.reviewer = input.value.trim(); if (state.reviewer) load(); } },
    el("h2", {}, "Who is reviewing?"),
    el("p", { class: "soft" }, "You will see leads and messages without knowing which model wrote them. Score each on its own. Use the same name each time to carry on where you stopped."),
    el("p", {}, el("label", { for: "reviewer" }, "Your name"), input),
    el("button", { class: "main" }, "Start")));
  input.focus();
}
async function load() {
  const data = await api("/api/items?reviewer=" + encodeURIComponent(state.reviewer));
  state.groups = data.groups; state.closed = data.closed; state.mock = data.mock;
  state.mine = Object.fromEntries(data.reviews.map((r) => [r.itemId, r]));
  const next = flat().findIndex((x) => !state.mine[x.item.id]);
  state.at = next < 0 ? 0 : next;
  show();
}

function given(g) {
  const list = (title, items) => items.length ? [el("h3", {}, title), el("ul", {}, items.map((t) => el("li", {}, t)))] : [];
  const v = g.given;
  if (g.kind === "lead") return el("details", { class: "card given", open: "" }, el("summary", {}, "What was asked for"),
    list("Sells to", v.sellsTo), list("Why now", v.whyNow), list("Who to contact", v.contacts), list("Leave out", v.exclusions), list("Fit score rule", v.fitRule));
  return el("details", { class: "card given", open: "" }, el("summary", {}, "Facts the writer was given"),
    el("p", {}, v.person), el("p", {}, v.reason + " (" + v.reasonDate + ")"),
    v.caresAbout && el("p", {}, "Cares about: " + v.caresAbout),
    list("Sources", v.evidence.map((e) => [e.quote || "", " ", link(e.url)]).map((x) => el("span", {}, x))),
    list("About the person", v.about.map((a) => (a.guess ? "Guess, not a fact: " : "") + a.text)),
    list("Earlier emails", v.earlier.map((e) => e.date + ": " + e.subject)),
    v.sent.map((m) => [el("h3", {}, "Already sent on " + m.sentAt), el("p", { class: "message", style: "font-size:14px" }, (m.subject ? m.subject + "\n\n" : "") + m.body)]),
    list("The user's feedback notes", v.feedback));
}
function leadCard(item) {
  const l = item.lead;
  const row = (k, v) => [el("dt", {}, k), el("dd", {}, v)];
  return el("div", { class: "card", "data-testid": "output" },
    el("h2", {}, l.company), el("p", {}, link(l.website)),
    el("p", {}, l.reason || "No reason given"), el("p", { class: "soft" }, (l.reasonDate || "No date") + ", ", link(l.reasonUrl)),
    l.reasonGuess ? el("p", { class: "soft" }, "Guess: " + l.reasonGuess) : null,
    el("h3", {}, "Contact"),
    el("dl", {}, row("Name", l.stakeholderName || "not given"), row("Title", l.title || "not given"), row("Role type", l.subPersona || "not given"),
      row("Email", l.email || "not found"), row("Email source", l.email ? link(l.emailSource) : "-"), row("LinkedIn", l.linkedinUrl ? link(l.linkedinUrl) : "not found")),
    el("h3", { style: "margin-top:14px" }, "About the person"),
    l.about.length ? el("ul", {}, l.about.map((a) => el("li", {}, (a.guess ? "Guess: " : "") + a.text + " ", a.url && link(a.url)))) : el("p", { class: "soft" }, "Nothing found"),
    el("h3", {}, "Sources"),
    el("ul", {}, item.evidence.map((e) => el("li", {}, (e.quote ? "“" + e.quote + "” " : "") + (e.publishedOn ? "(" + e.publishedOn + ") " : ""), link(e.url)))));
}
const draftCard = (item) => el("div", { class: "card", "data-testid": "output" }, item.subject && el("h2", {}, item.subject), el("p", { class: "message" }, item.body));

function choice(name, legend, hint, options, current) {
  return el("fieldset", {}, el("legend", {}, legend), hint && el("div", { class: "soft" }, hint),
    el("div", { class: "choices" }, options.map(([value, label]) => el("label", {}, el("input", { type: "radio", name, value, checked: String(current) === value }), " " + label))));
}
const five = [1, 2, 3, 4, 5].map((n) => [String(n), String(n)]);

function show() {
  progress();
  const all = flat();
  if (!all.length) return render(el("div", { class: "card" }, el("h2", {}, "Nothing to review"), el("p", {}, "This run produced no leads or drafts. See the error rates in the report.")));
  const { g, item } = all[state.at];
  const old = state.mine[item.id]; const s = old ? old.scores : {}; const c = s.contact || {};
  const error = el("p", { class: "error", role: "alert" });
  const note = el("textarea", { id: "note", rows: "2", maxlength: "2000" }); note.value = old ? old.note : "";
  const move = (d) => { state.at = Math.min(all.length - 1, Math.max(0, state.at + d)); show(); scrollTo(0, 0); };
  const form = el("form", { class: "card", "data-testid": "review-form", onsubmit: save },
    item.kind === "lead" ? [
      choice("fit", "Lead fit", "1 is a poor match for what was asked for, 5 is ideal", five, s.fit),
      choice("grounding", "Do the sources back the claims?", "Open the links to check", [["yes", "Yes"], ["partial", "Partly"], ["no", "No"]], s.grounding),
      el("fieldset", {}, el("legend", {}, "Contact details that are there and look right"), el("div", { class: "choices" },
        [["name", "Name"], ["title", "Title"], ["email", "Email with source"], ["linkedin", "LinkedIn"]].map(([k, t]) => el("label", {}, el("input", { type: "checkbox", name: "contact", value: k, checked: !!c[k] }), " " + t)))),
    ] : [
      choice("accuracy", "Accuracy", "5 means no claim goes beyond the facts given", five, s.accuracy),
      choice("relevance", "Relevance", "To this person and their reason to act now", five, s.relevance),
      choice("tone", "Tone", "Would you be happy to send it as yours?", five, s.tone),
    ],
    choice("decision", item.kind === "lead" ? "Would you contact this lead?" : "Would you send this, with small edits at most?", null, [["accept", "Accept"], ["reject", "Reject"]], old && old.decision),
    el("label", { for: "note" }, "Note (optional)"), note, error,
    el("div", { class: "row" }, el("button", { class: "main", disabled: state.closed }, "Save and next"),
      el("button", { type: "button", disabled: state.at === 0, onclick: () => move(-1) }, "Back"),
      el("button", { type: "button", disabled: state.at === all.length - 1, onclick: () => move(1) }, "Skip")));
  async function save(e) {
    e.preventDefault();
    const f = new FormData(form); const n = (k) => Number(f.get(k)); const has = f.getAll("contact");
    const review = { itemId: item.id, kind: item.kind, reviewer: state.reviewer, decision: f.get("decision"), note: note.value,
      scores: item.kind === "lead" ? { fit: n("fit"), grounding: f.get("grounding"), contact: { name: has.includes("name"), title: has.includes("title"), email: has.includes("email"), linkedin: has.includes("linkedin") } }
        : { accuracy: n("accuracy"), relevance: n("relevance"), tone: n("tone") } };
    try { state.mine[item.id] = await api("/api/reviews", review); } catch (x) { error.textContent = x.message; return; }
    if (state.at < all.length - 1) move(1); else done();
  }
  render(
    state.mock && el("div", { class: "banner" }, "Practice data from a mock run. The outputs are made up."),
    state.closed && el("div", { class: "banner" }, "The models have been revealed, so this run no longer takes reviews."),
    el("h2", {}, g.title), el("p", { class: "soft" }, "Candidate " + item.label + " of " + g.items.length + ". Order is shuffled."),
    el("div", { class: "cols" }, el("div", {}, item.kind === "lead" ? leadCard(item) : draftCard(item)), el("div", {}, form, given(g))));
}
function done() {
  progress();
  const left = flat().filter((x) => !state.mine[x.item.id]).length;
  render(el("div", { class: "card" }, el("h2", {}, left ? "End of the list" : "You have reviewed everything"),
    el("p", {}, left ? left + " still to do. Use Review to go to the next one." : "Let any other reviewers finish before you open the results.")));
}

async function showResults() {
  const r = await api("/api/results"); const p = r.progress;
  const counts = p.reviewed + " of " + p.total + " outputs have at least one review, from " + p.reviewers + (p.reviewers === 1 ? " reviewer." : " reviewers.");
  if (!r.unblinded) {
    return render(el("div", { class: "card" }, el("h2", {}, "Reveal the models?"), el("p", {}, counts),
      el("p", {}, "This shows which model wrote what. It cannot be undone, and no more reviews can be added to this run."),
      el("button", { class: "main", onclick: async () => { await api("/api/unblind", { confirm: true }); state.closed = true; showResults(); } }, "Reveal models and close reviews")));
  }
  render(
    r.mock && el("div", { class: "banner" }, "Mock run. Outputs, costs and times are made up and say nothing about the models."),
    r.status !== "finished" && el("div", { class: "banner" }, "This run ended early (" + r.status.replace("_", " ") + "), so models may not have the same number of outputs."),
    el("h2", {}, "Results by model"), el("p", {}, counts),
    r.tables.map((t) => el("div", { class: "card" }, el("h3", {}, t.title), el("div", { class: "scroll" }, el("table", {},
      el("thead", {}, el("tr", {}, t.head.map((h) => el("th", { scope: "col" }, h)))), el("tbody", {}, t.rows.map((row) => el("tr", {}, row.map((x) => el("td", {}, x))))))))),
    el("p", {}, el("a", { href: "/summary.csv" }, "Download the summary"), " or ", el("a", { href: "/reviews.csv" }, "every review"), " as CSV."));
}
document.getElementById("to-review").onclick = () => state.reviewer ? load() : askName();
document.getElementById("to-results").onclick = showResults;
askName();
</script>
</body>
</html>`;
