import { describe, expect, it } from "vitest";
import { shortNews } from "@/lib/headline";
import { checkHeadline } from "@/lib/services/client-match";

describe("The news as a headline", () => {
  it.each([
    ["On 22 December 2026, Marigold Kitchens opened 17 restaurants across five states.", "Marigold Kitchens", "Opened 17 restaurants across five states"],
    ["On December 22, 2026, Marigold Kitchens has opened 17 restaurants.", "Marigold Kitchens Pvt Ltd", "Opened 17 restaurants"],
    ["In December 2026, Oak & Ember launched a barista academy. It takes 300 staff.", "Oak & Ember", "Launched a barista academy"],
    ["In early December, Oak & Ember is opening three shops.", "Oak & Ember", "Opening three shops"],
    ["Tidewater Diagnostics (Pune) appointed Dr. Joel Mathew as Head of HR on 18 December 2026.", "Tidewater Diagnostics", "Appointed Dr. Joel Mathew as Head of HR"],
    ["The Juniper Group will host a summit in February.", "Juniper Group", "Will host a summit in February"],
  ])("leaves out the date and the company: %s", (fact, company, headline) => {
    expect(shortNews(fact, company)).toBe(headline);
  });

  it("cuts nothing else that looks like a date or a name", () => {
    expect(shortNews("In 12 cities, Bluefin opened branches.", "Bluefin")).toBe("In 12 cities, Bluefin opened branches");
    expect(shortNews("Acme Foods opened a plant.", "Acme")).toBe("Acme Foods opened a plant");
    expect(shortNews("Acme and Zesty Foods merged.", "Acme")).toBe("Acme and Zesty Foods merged");
    expect(shortNews("Acme's founder stepped down.", "Acme")).toBe("Acme's founder stepped down");
    expect(shortNews("May brought 40 new stores.", "Acme")).toBe("May brought 40 new stores");
    expect(shortNews("Acme.", "Acme")).toBe("Acme");
  });

  const FACT = "On 22 December 2026, Marigold Kitchens opened 17 restaurants across five states and named Priya Raman as its Head of HR.";
  const check = (s: string | null, fact: string | null = FACT) => checkHeadline(s, "Marigold Kitchens", fact);

  it("takes the model's words when the news says the same", () => {
    expect(check("Opened 17 restaurants across five states")).toBe("Opened 17 restaurants across five states");
    expect(check("Named Priya Raman as Head of HR.")).toBe("Named Priya Raman as Head of HR");
    expect(check("Marigold Kitchens opened 17 restaurants")).toBe("Opened 17 restaurants");
  });

  it("drops them when they say more, or say it wrongly", () => {
    expect(check("Opened 70 restaurants")).toBeNull();
    expect(check("Named Anil Kapoor as Head of HR")).toBeNull();
    expect(check("Opened 17 restaurants, so it likely needs training")).toBeNull();
    expect(check("An impressive expansion across five states")).toBeNull();
    expect(check("Opened")).toBeNull();
    expect(check(`Opened 17 restaurants ${"and more ".repeat(10)}`)).toBeNull();
    // Without news there is nothing to say, whatever the model wrote.
    expect(check("Opened 17 restaurants", null)).toBeNull();
    expect(check(null)).toBeNull();
  });
});
