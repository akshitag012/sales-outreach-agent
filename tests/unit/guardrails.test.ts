import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(__dirname, "../..");
const CODE_DIRS = ["app", "lib", "db", "jobs", "components", "prompts", "scripts"];
const CODE_FILES = ["auth.ts", "proxy.ts"];

function walk(dir: string): string[] {
  let out: string[] = [];
  let entries: string[] = [];
  try {
    entries = readdirSync(dir);
  } catch {
    return out;
  }
  for (const e of entries) {
    if (e === "node_modules" || e.startsWith(".")) continue;
    const p = path.join(dir, e);
    if (statSync(p).isDirectory()) out = out.concat(walk(p));
    else if (/\.(ts|tsx|js|mjs|md)$/.test(e)) out.push(p);
  }
  return out;
}

function codeFiles() {
  return [
    ...CODE_DIRS.flatMap((d) => walk(path.join(ROOT, d))),
    ...CODE_FILES.map((f) => path.join(ROOT, f)).filter((f) => {
      try {
        return statSync(f).isFile();
      } catch {
        return false;
      }
    }),
  ];
}

describe("hard rules", () => {
  it("the app sends no email at all: no mail provider and no digest mailer (T5 lives on the home page)", () => {
    const hits = codeFiles().filter((f) => /api\.resend\.com|deliverDigest|nodemailer|sendgrid|@\/lib\/email/i.test(readFileSync(f, "utf8")));
    expect(hits.map((f) => path.relative(ROOT, f))).toEqual([]);
  });

  it("no code path sends email: messages.send is never called", () => {
    // Built from parts so this file does not match itself.
    const needles = ["messages" + ".send", "messages/" + "send", "drafts" + ".send", "drafts/" + "send"];
    const hits = codeFiles().filter((f) => {
      const text = readFileSync(f, "utf8");
      return needles.some((n) => text.includes(n));
    });
    expect(hits).toEqual([]);
  });

  it("never requests a linkedin.com page", () => {
    const pattern = new RegExp("fetch\\([^)]*linked" + "in\\.com", "i");
    const hits = codeFiles().filter((f) => pattern.test(readFileSync(f, "utf8")));
    expect(hits).toEqual([]);
  });
});
