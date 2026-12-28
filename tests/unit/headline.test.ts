import { describe, expect, it } from "vitest";
import { shortNews } from "@/lib/headline";
import { checkHeadline } from "@/lib/services/client-match";

/** The day of the article, which the list shows below the headline. */
const ON = "2026-12-22";

describe("The news as a headline", () => {
  it.each([
    ["On 22 December 2026, Marigold Kitchens opened 17 restaurants across five states.", "Marigold Kitchens", "Opened 17 restaurants across five states"],
    ["On December 22, 2026, Marigold Kitchens has opened 17 restaurants.", "Marigold Kitchens Pvt Ltd", "Opened 17 restaurants"],
    ["In December 2026, Oak & Ember launched a barista academy. It takes 300 staff.", "Oak & Ember", "Launched a barista academy"],
    ["In early December, Oak & Ember is opening three shops.", "Oak & Ember", "Opening three shops"],
    ["Tidewater Diagnostics (Pune) appointed Dr. Joel Mathew as Head of HR on 18 December 2026.", "Tidewater Diagnostics", "Appointed Dr. Joel Mathew as Head of HR"],
    ["Tidewater Diagnostics won a contract in November 2026.", "Tidewater Diagnostics", "Won a contract"],
    ["The Juniper Group will host a summit in February.", "Juniper Group", "Will host a summit in February"],
    ["Tidewater Retail has been named among the 50 best workplaces in India.", "Tidewater Retail", "Named among the 50 best workplaces in India"],
  ])("leaves out the date and the company: %s", (fact, company, headline) => {
    expect(shortNews(fact, company, ON)).toBe(headline);
  });

  it.each([
    ["Bluefin Bank named K. Krithivasan as its chief executive.", "Bluefin Bank", "Named K. Krithivasan as its chief executive"],
    ["Oak & Ember raised $20 million from J. P. Marlow and two family offices.", "Oak & Ember", "Raised $20 million from J. P. Marlow and two family offices"],
    ["Marigold Labs received U.S. Food and Drug Administration approval. It sells from May.", "Marigold Labs", "Received U.S. Food and Drug Administration approval"],
    ["Marigold Labs bought Zed Corp. India for $5 million.", "Marigold Labs", "Bought Zed Corp. India for $5 million"],
    ["Marigold Labs raised a Series B. It plans to double its team.", "Marigold Labs", "Raised a Series B"],
  ])("does not stop at an initial or a short form: %s", (fact, company, headline) => {
    expect(shortNews(fact, company, ON)).toBe(headline);
  });

  it("keeps the date of an event that is still to come, and any date the list does not show", () => {
    expect(shortNews("Tidewater Retail will hold its sales summit in Goa on 14 February 2027.", "Tidewater Retail", ON)).toBe("Will hold its sales summit in Goa on 14 February 2027");
    expect(shortNews("Tidewater Retail will hold its sales summit in Goa on 29 December 2026.", "Tidewater Retail", ON)).toBe("Will hold its sales summit in Goa on 29 December 2026");
    expect(shortNews("Orbit Pay opened applications for a cohort that begins in March 2027.", "Orbit Pay", ON)).toBe("Opened applications for a cohort that begins in March 2027");
    expect(shortNews("By March 2027, Tidewater Retail will open 40 stores.", "Tidewater Retail", ON)).toBe("By March 2027, Tidewater Retail will open 40 stores");
    expect(shortNews("Tidewater Retail opened 40 stores in March 2025.", "Tidewater Retail", ON)).toBe("Opened 40 stores in March 2025");
    expect(shortNews("Tidewater Retail opened 40 stores on 18 December 2026.", "Tidewater Retail", null)).toBe("Opened 40 stores on 18 December 2026");
    // Reported in January, happened in December.
    expect(shortNews("Tidewater Retail opened 40 stores on 28 December.", "Tidewater Retail", "2027-01-04")).toBe("Opened 40 stores");
  });

  it("cuts nothing else that looks like a date or a name", () => {
    const same = (fact: string, company: string) => expect(shortNews(`${fact}.`, company, ON)).toBe(fact);
    same("In 12 cities, Bluefin opened branches", "Bluefin");
    same("Acme Foods opened a plant", "Acme");
    same("Acme and Zesty Foods merged", "Acme");
    same("Acme's founder stepped down", "Acme");
    same("Acme co-founder raised $5 million for a new company", "Acme");
    same("May brought 40 new stores", "Acme");
    same("In December 2026 alone, Acme opened 12 stores", "Acme");
    same("In December quarter results, Acme doubled its profit", "Acme");
    same("Mahogany group will invest Rs 500 crore in a new plant", "Mahogany Logistics");
    same("India raised import duty on steel", "India Steel Works");
    same("The company has opened 40 cafes", "The Good Bowl");
    same("Acme had its licence suspended", "Acme");
    same("Acme has not paid its staff since October", "Acme");
    same("Acme has 40 stores", "Acme");
    same("Acme", "Acme");
    expect(shortNews("Acme was founded in December 2026.", "Acme", ON)).toBe("Acme was founded in December 2026");
  });

  const FACT = "On 22 December 2026, Marigold Kitchens opened 17 restaurants across five states and named Priya K. Raman as its Head of HR.";
  const check = (s: string | null, fact: string | null = FACT) => checkHeadline(s, "Marigold Kitchens", fact, ON);

  it("takes the model's words when the news says the same", () => {
    expect(check("Opened 17 restaurants across five states")).toBe("Opened 17 restaurants across five states");
    expect(check("Named Priya K. Raman as Head of HR.")).toBe("Named Priya K. Raman as Head of HR");
    expect(check("Marigold Kitchens opened 17 restaurants")).toBe("Opened 17 restaurants");
  });

  it("drops them when they say more, or say it wrongly", () => {
    expect(check("Opened 70 restaurants")).toBeNull();
    expect(check("Named Anil Kapoor as Head of HR")).toBeNull();
    expect(check("Opened 17 restaurants, so it likely needs training")).toBeNull();
    expect(check("An impressive expansion across five states")).toBeNull();
    expect(check("Opened 17 restaurants. Named a Head of HR.")).toBeNull();
    expect(check("Opened")).toBeNull();
    expect(check(`Opened 17 restaurants ${"and more ".repeat(10)}`)).toBeNull();
    // Without news there is nothing to say, whatever the model wrote.
    expect(check("Opened 17 restaurants", null)).toBeNull();
    expect(check(null)).toBeNull();
  });

  it("does not turn a plan, talks or a denial into something that happened", () => {
    const plan = "Marigold Kitchens plans to open 40 stores by March 2027.";
    expect(check("Opened 40 stores", plan)).toBeNull();
    expect(check("Plans to open 40 stores by March 2027", plan)).toBe("Plans to open 40 stores by March 2027");
    expect(check("Raised $50 million", "Marigold Kitchens is in talks to raise $50 million.")).toBeNull();
    expect(check("In talks to raise $50 million", "Marigold Kitchens is in talks to raise $50 million.")).toBe("In talks to raise $50 million");
    expect(check("Cut 300 jobs", "Marigold Kitchens denied reports that it cut 300 jobs.")).toBeNull();
    expect(check("Opened 12 clinics", "Marigold Kitchens is opening 12 clinics.")).toBeNull();
    expect(check("Opening 12 clinics", "Marigold Kitchens is opening 12 clinics.")).toBe("Opening 12 clinics");
  });
});
