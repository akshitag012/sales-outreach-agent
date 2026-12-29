import { describe, expect, it } from "vitest";
import { stripFor } from "@/app/outreach/(in)/search-strip";
import type { SearchView } from "@/lib/services/user-view";

const search = (o: Partial<SearchView>) => ({ running: false, found: 0, target: 10, why: null, broke: false, ...o }) as SearchView;
const why = "It reached the spending limit for one search.";

describe("the strip about the search", () => {
  it("tells the person who runs it why it stopped", () => {
    expect(stripFor(search({ found: 3, why }), { latest: null, drafting: 0, visiting: false })).toMatchObject({ title: "Found 3 of 10 leads", text: why, fix: true });
    expect(stripFor(search({ why }), { latest: null, drafting: 0, visiting: false })?.title).toBe("The search found no new leads");
  });

  it("tells a client on their private link what it found, and never why it stopped", () => {
    const visit = { latest: null, drafting: 0, visiting: true };
    expect(stripFor(search({ why }), visit)).toBeNull();
    expect(stripFor(search({ why: "Something went wrong on our side.", broke: true }), visit)).toBeNull();
    const some = stripFor(search({ found: 3, why }), visit)!;
    expect(some.title).toBe("Found 3 leads");
    expect(some.text).not.toContain("limit");
    expect(some.fix).toBeFalsy();
    expect(stripFor(search({ running: true }), visit)?.busy).toBe(true);
  });
});
