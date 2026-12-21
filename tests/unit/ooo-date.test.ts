import { describe, expect, it } from "vitest";
import { awayUntil, isAutoReply, isAway, returnDate, saysLeft } from "@/lib/ooo";

/** Monday 21 December 2026. */
const ON = "2026-12-21";

describe("Reading the first day back from an out of office message", () => {
  it.each([
    // The date is the first day back.
    ["I am on leave and will be back on 5 January.", "2027-01-05"],
    ["I will return on Monday, January 4th, 2027.", "2027-01-04"],
    ["Returning to the office on 04 Jan 2027", "2027-01-04"],
    ["I'll be back in the office on 2027-01-04.", "2027-01-04"],
    ["I will not be back until 5 January.", "2027-01-05"],
    ["I won't be able to respond until 5 January.", "2027-01-05"],
    // The date is the last day away.
    ["I am out of office until 5 January.", "2027-01-06"],
    ["I am out from 22 December to 2 January with no email.", "2027-01-03"],
    ["Our office is closed 24-31 December.", "2027-01-01"],
    ["Our office is closed December 24-31.", "2027-01-01"],
    ["On annual leave 22/12/2026 - 01/01/2027.", "2027-01-02"],
    ["I am out of the office on 22 December.", "2026-12-23"],
    // Several dates: the latest wins.
    ["Out from 22 Dec to 1 Jan. I will be back at work on 4 Jan.", "2027-01-04"],
    // Day and month could be either way round: the later one that fits a leave.
    ["I am back on 05/01/2027.", "2027-01-05"],
    ["I am back on 01/05/2027.", "2027-01-05"],
    // No date, but a clear time.
    ["I'm travelling and will be back on Thursday.", "2026-12-24"],
    ["I am away until Friday.", "2026-12-26"],
    ["I will be back next week.", "2026-12-28"],
    ["I am out all of next week.", "2027-01-04"],
    ["I am on leave for the next two weeks.", "2027-01-04"],
    ["Back in January. Happy holidays!", "2027-01-01"],
    ["I am out until the end of the month.", "2027-01-01"],
    ["On parental leave until end of February.", "2027-03-01"],
    ["I'll be back tomorrow.", "2026-12-22"],
  ])("%s", (text, want) => {
    expect(returnDate(text, ON)).toBe(want);
  });

  it.each([
    ["no date", "I am out of the office with limited access to email."],
    ["office hours are not dates", "I am away. The desk is open 9.00 to 5.30, 24/7 on +91 80 1234 5678."],
    ["a date that has passed", "I am out of office until 10 December."],
    ["a date about something else", "I am away. Our summit was announced on 3 March."],
    ["dates in the quoted original", "I am away.\n\nOn Mon, 21 Dec 2026 at 10:00, Sam wrote:\n> Could we meet, I am back on 8 January?"],
  ])("finds nothing in: %s", (_why, text) => {
    expect(returnDate(text, ON)).toBeNull();
  });

  it("waits 7 days when no date is given", () => {
    expect(awayUntil("I am out of the office.", ON)).toEqual({ until: "2026-12-28", stated: false });
    expect(awayUntil("Back on 5 January.", ON)).toEqual({ until: "2027-01-05", stated: true });
  });

  it("is away up to, but not on, the first day back", () => {
    expect(isAway("2027-01-05", "2027-01-04")).toBe(true);
    expect(isAway("2027-01-05", "2027-01-05")).toBe(false);
    expect(isAway(null, "2027-01-05")).toBe(false);
  });
});

describe("Telling an auto reply from a person", () => {
  const m = (subject: string, autoReply = false, from = "Rhea <rhea@copperleaf.test>") => ({ subject, autoReply, from });
  it.each([
    m("Automatic reply: Copperleaf Bank and a quick idea"),
    m("Out of office Re: Copperleaf Bank"),
    m("Auto-Reply: hello"),
    m("Re: Copperleaf Bank and a quick idea", true),
  ])("auto: $subject", (x) => expect(isAutoReply(x)).toBe(true));
  it.each([
    m("Re: Copperleaf Bank and a quick idea"),
    m("Re: Out of office booth idea"),
    m("Undeliverable: hello", true, "MAILER-DAEMON@copperleaf.test"),
  ])("not auto: $subject", (x) => expect(isAutoReply(x)).toBe(false));

  it("spots someone who has left", () => {
    expect(saysLeft("Rhea is no longer with Copperleaf Bank. Please write to hr@copperleaf.test.")).toBe(true);
    expect(saysLeft("I have left for the day.")).toBe(false);
  });
});
