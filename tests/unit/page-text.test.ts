import { describe, expect, it } from "vitest";
import { pageText } from "@/lib/links";

const at = "https://www.acme.test/";
const text = (html: string) => pageText(html, at).text;

describe("The words on a page", () => {
  it("puts the title and description first, then one line per block", () => {
    const html = `<html><head><title>Acme Burgers</title><meta name="description" content="Burgers &amp; fries in 14 cities"></head><body><h1>Hot food</h1><p>We run <b>1,200</b> restaurants.</p></body></html>`;
    expect(text(html).split("\n")).toEqual(["Acme Burgers", "Burgers & fries in 14 cities", "Hot food", "We run 1,200 restaurants."]);
  });

  it("leaves out scripts, styles, comments and anything else people do not see", () => {
    const html = `<body><script>var a = "<p>secret</p>";</script><style>p{}</style><!-- <p>note</p> --><noscript>Turn on scripts</noscript><svg><text>icon</text></svg><p>Shown</p><script>never closed`;
    expect(text(html)).toBe("Shown");
  });

  it("turns entities into characters, without dashes, and survives odd ones", () => {
    expect(text("<p>Caf&#233; &#x26; bar &ndash; Pune&nbsp;&rsquo;26 &unknown; &#99999999;</p>")).toMatch(/^Café & bar - Pune '26 &unknown; /);
  });

  it("says each repeated line once", () => {
    expect(text("<nav><li>Our menu</li></nav><nav><li>Our menu</li></nav><p>Our menu</p>")).toBe("Our menu");
  });

  it("finds the site's own about page, and no one else's", () => {
    const about = (html: string) => pageText(html, at).aboutUrl;
    expect(about(`<a class="x" href="/about-us#team">About</a>`)).toBe("https://www.acme.test/about-us");
    expect(about(`<a href='https://acme.test/en/who-we-are/'>Us</a>`)).toBe("https://acme.test/en/who-we-are/");
    expect(about(`<a href="https://other.test/about">Partner</a><a href="mailto:hi@acme.test">Mail</a><a href="javascript:go()">Go</a><a href="/about/careers/jobs">Jobs</a>`)).toBeNull();
  });
});
