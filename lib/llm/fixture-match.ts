/** Fixture replies for comparing leads with the client list. */
import { readInput } from "./index";
import { shortNews } from "@/lib/headline";
import { registerDefaultHandler } from "./fixture";
import type { ClientMatchVars } from "@/prompts/client-match";

/** Words that show the kind of business, and what two of a kind have in common. */
const KINDS = [
  { words: /\b(?:restaurants?|burgers?|foods?|snacks?|cafes?|kitchens?|bakery|pizza|coffee)\b/i, common: "sell food made for busy people, and depend on teams who serve it the same way every day", sites: true },
  { words: /\b(?:hospitals?|diagnostics?|clinics?|health\w*|patients?)\b/i, common: "look after patients at many sites, and depend on nurses and technicians", sites: true },
  { words: /\b(?:banks?|lends?|lending|loans?|insur\w+|fintech|payments?)\b/i, common: "serve small businesses with loans and accounts", sites: true },
  { words: /\b(?:retail|shops?|stores?|supermarkets?|fashion|clothing)\b/i, common: "run shops with a manager in each one", sites: true },
  { words: /\b(?:courses?|certificates?|schools?|learning|education|university)\b/i, common: "teach working adults, and hire trainers to do it", sites: false },
  { words: /\b(?:parcels?|deliver\w*|logistics|freight|warehouses?)\b/i, common: "move goods for other companies, with drivers and depots to run", sites: true },
  { words: /\b(?:software|saas|apps?|platform)\b/i, common: "sell software to other companies", sites: false },
];
const kindOf = (s: string | null) => KINDS.find((k) => k.words.test(s ?? ""));
const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1).replace(/\.$/, "");

registerDefaultHandler("client_match", (req) => {
  const v = readInput<ClientMatchVars>(req.user);
  const clients = v.clients.map((c) => ({ ...c, kind: kindOf(c.about) ?? kindOf(c.company) }));
  const compare = (l: ClientMatchVars["leads"][number]) => {
    const kind = kindOf(l.does) ?? kindOf(l.company);
    const none = v.profile[0]
      ? { id: l.id, client: null, also: [], strength: "none", profileLine: v.profile[0].line, because: `It fits because you want ${lower(v.profile[0].text)}.` }
      : { id: l.id, client: null, also: [], strength: "none", profileLine: null, because: null };
    if (!kind) return none;
    const like = clients.filter((c) => c.kind === kind);
    const near = like[0] ?? (kind.sites ? clients.find((c) => c.kind?.sites) : undefined);
    if (!near) return none;
    const mine = near.relation === "current" || near.relation === "past";
    const carries = near.work && mine ? `, so your work there (${lower(near.work)}) suits this one too` : near.relation === "talking" ? ", so what you are discussing suits this one too" : "";
    const common = like.length ? `Both ${kind.common}` : "Both run many sites with a manager in each one";
    return { id: l.id, client: near.company, also: like.slice(1, 3).map((c) => c.company), strength: like.length ? "close" : "partial", profileLine: null, because: `${common}${carries}.` };
  };
  return { json: { matches: v.leads.map((l) => ({ ...compare(l), headline: l.news ? shortNews(l.news, l.company, null) : null })) } };
});
