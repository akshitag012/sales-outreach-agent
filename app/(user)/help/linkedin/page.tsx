import Link from "next/link";
import { chromePrompt } from "@/lib/chrome-prompt";

export const metadata = { title: "Sending on LinkedIn" };

const SAMPLE = chromePrompt({
  profileUrl: "https://www.linkedin.com/in/their-profile",
  name: "Nisha Varghese",
  company: "Halden Software",
  firstTouch: true,
  message: "Hi Nisha, saw Halden is giving 1,400 people an AI assistant. I run two hour sessions where teams build something real with it. Open to a look?",
});

/** How to send LinkedIn messages by hand, and how to use Claude in Chrome in your own browser if you choose to. */
export default function LinkedInHelpPage() {
  return (
    <>
      <section className="head pad">
        <p className="mono muted">Help</p>
        <h1>Sending your LinkedIn messages</h1>
        <p className="body lede">
          The app writes your LinkedIn messages. You send them from your own account. It never logs in to LinkedIn, opens LinkedIn pages for you,
          or sends anything there.
        </p>
      </section>
      <nav className="toc pad" aria-label="On this page" style={{ marginTop: 0, paddingLeft: 0, paddingRight: 0, borderLeft: 0 }}>
        <a href="#by-hand">
          <span className="mono n">01</span>
          <span className="t">Send by hand, about 1 minute each</span>
        </a>
        <a href="#chrome">
          <span className="mono n">02</span>
          <span className="t">Use Claude in Chrome in your browser</span>
        </a>
        <a href="#risks">
          <span className="mono n">03</span>
          <span className="t">Risks and limits</span>
        </a>
      </nav>

      <section className="pad" style={{ paddingTop: 16, paddingBottom: 96 }}>
        <div className="read">
          <h2 id="by-hand">01. Send by hand</h2>
          <p>Every approved LinkedIn message on Today has these steps next to it.</p>
          <ol>
            <li>Click Copy message.</li>
            <li>Click Open profile. The person&apos;s profile opens in a new tab.</li>
            <li>
              For a first message, click Connect, then Add a note, and paste. LinkedIn notes allow 300 characters, so the drafts stay under that. If
              you are already connected, click Message and paste instead.
            </li>
            <li>For a follow up, click Message and paste.</li>
            <li>Send it, come back to the app, and click Yes, I sent it. That starts the clock for the next follow up.</li>
          </ol>
          <p>If a profile was not found, search LinkedIn for the person&apos;s name and company, and check their current job before you send.</p>

          <h2 id="chrome">02. Use Claude in Chrome in your own browser</h2>
          <p>
            Claude in Chrome is a browser extension from Anthropic. It lets Claude click and type in your own Chrome, where you are already signed in
            to LinkedIn. You can ask it to open a profile and paste your note, then you check it and click Send yourself. This runs on your computer,
            in your account, under your control. The app does not set it up or run it for you.
          </p>
          <h3>Set it up once</h3>
          <ol>
            <li>You need a paid Claude plan. Install Claude in Chrome from the Chrome Web Store and sign in with your Claude account.</li>
            <li>Pin the extension, then click it to open Claude in the side panel.</li>
            <li>When Claude asks for permission to act on linkedin.com, allow it for this site only.</li>
          </ol>
          <h3>Send a message with it</h3>
          <ol>
            <li>Approve the LinkedIn draft on Today.</li>
            <li>Click Copy for Claude in Chrome under the message. It copies an instruction like the one below, with that lead&apos;s profile and your message.</li>
            <li>Paste it into Claude in the side panel and watch it work. It stops before sending.</li>
            <li>Read the note in LinkedIn, click Send yourself, and mark it sent in the app.</li>
          </ol>
          <span className="prompt" data-testid="chrome-prompt">
            {SAMPLE}
          </span>
          <p>Do one lead at a time. Do not ask it to go through a list of profiles or to send without you.</p>

          <h2 id="risks">03. Risks and limits</h2>
          <div className="callout warn">
            <p style={{ marginTop: 0 }}>
              LinkedIn&apos;s User Agreement does not allow bots or other automated methods to send messages or connection requests. Using a browser
              agent on LinkedIn is at your own risk. LinkedIn can restrict or close accounts it sees as automated.
            </p>
          </div>
          <ul>
            <li>Stay in the loop on every message: let Claude fill in the note, and click Send yourself.</li>
            <li>LinkedIn limits how many connection requests you can send each week. Send a few a day, at the pace you would by hand.</li>
            <li>Anything Claude can see in that tab, it can read. Close tabs with private information before you start, and stop it at any time from the side panel.</li>
            <li>If LinkedIn shows a warning or a security check, stop and finish by hand.</li>
          </ul>
          <p>
            <Link href="/today">Back to today&apos;s leads</Link>
          </p>
        </div>
      </section>
    </>
  );
}
