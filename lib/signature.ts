/**
 * Draft sign offs are added by the app, not the model, so every draft ends with the user's own name or
 * signature (never the company name or a made-up sign off).
 */
export type Sender = { name: string | null; signature: string | null };

const CLOSINGS = /^(thanks|thank you|many thanks|regards|best|best regards|kind regards|warm regards|cheers|sincerely|looking forward)[,.!]?$/i;

/** Removes a sign off the model added anyway: closing lines, a lone name, or a trailing "- Name". */
export function stripSignOff(body: string, sender: Sender, company?: string | null): string {
  const names = [sender.name, sender.name?.split(" ")[0], company].filter((x): x is string => !!x && x.length > 1).map((x) => x.toLowerCase());
  const isName = (line: string) => {
    const t = line.replace(/^[-–—]\s*/, "").replace(/[.,!]$/, "").trim().toLowerCase();
    return names.includes(t) || /^[-–—]\s*\S+(\s\S+){0,3}$/.test(line.trim());
  };
  const lines = body.trimEnd().split("\n");
  while (lines.length > 1) {
    const last = lines[lines.length - 1]!.trim();
    if (last === "" || CLOSINGS.test(last) || isName(last)) lines.pop();
    else break;
  }
  // A one-line message (LinkedIn) ending in " - Name" or " — Company".
  let out = lines.join("\n").trimEnd();
  for (const n of names) {
    const re = new RegExp(`\\s*[-–—]\\s*${n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}[.!]?$`, "i");
    out = out.replace(re, "");
  }
  return out.trimEnd();
}

/** The sign off for a channel: the full signature on email, the first name on LinkedIn. */
export function signOff(channel: "email" | "linkedin", sender: Sender): string | null {
  const first = sender.name?.trim().split(/\s+/)[0] ?? null;
  if (channel === "linkedin") return first;
  return sender.signature?.trim() || first;
}

export function withSignOff(channel: "email" | "linkedin", body: string, sender: Sender, company?: string | null): string {
  const clean = stripSignOff(body, sender, company);
  const s = signOff(channel, sender);
  if (!s) return clean;
  return channel === "email" ? `${clean}\n\n${s}` : `${clean} - ${s}`;
}
