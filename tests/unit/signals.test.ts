import { describe, expect, it } from "vitest";
import { signalOf } from "@/lib/signals";

describe("The kind of news a lead was picked for", () => {
  const cases: [string, ReturnType<typeof signalOf>][] = [
    ["Orbit Pay raised $40 million in a Series C round led by two funds.", "funding"],
    ["Copperleaf Bank filed its DRHP for an initial public offering.", "funding"],
    ["Helio Health appointed Asha Pillai as chief executive officer.", "leader"],
    ["Meera Shah joined Ridgeline Learning as its new CHRO in November.", "leader"],
    ["KiteKart plans to hire 300 people next year.", "hiring"],
    ["Acme Burgers opened its 200th store in Pune.", "expansion"],
    ["Lumen Diagnostics acquired a chain of labs.", "expansion"],
    ["Bluepeak was certified as a Great Place to Work.", "award"],
    ["Tidewater will hold its annual day in January.", "event"],
    ["Cedar Health started a leadership programme for its nurses.", "people"],
    ["Kestrel launched an app for parents.", "launch"],
    ["Revenue grew 30% in the last quarter.", "results"],
  ];
  for (const [text, kind] of cases) it(`${kind}: ${text}`, () => expect(signalOf(text)).toBe(kind));

  it("goes by the first sentence that says something clear", () => {
    expect(signalOf("Northwind is a logistics firm. It opened a warehouse in Chennai. It raised $5 million in 2020.")).toBe("expansion");
  });

  it("does not take a figure with a full stop for the end of a sentence", () => {
    expect(signalOf("The company, worth Rs. 500 crore, was ranked among the best employers.")).toBe("award");
  });

  it("says nothing when the words say nothing", () => {
    for (const x of [null, undefined, "", "It is a company in Pune."]) expect(signalOf(x)).toBeNull();
  });
});
