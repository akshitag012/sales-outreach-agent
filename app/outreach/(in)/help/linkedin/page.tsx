import Link from "next/link";
import { chromePrompt } from "@/lib/chrome-prompt";

export const metadata = { title: "Sending on LinkedIn" };

const SAMPLE = chromePrompt({
  profileUrl: "https://www.linkedin.com/in/their-profile",
  name: "Nisha Varghese",
  company: "Halden Software",
  firstTouch: true,
  message: "Hi Nisha, saw Halden is giving 1,400 people an AI assistant. I run two hour sessions where teams build something real with it. I'd love to spend 20 mins with you learning about your journey and seeing how we can help.",
});

/** How to send LinkedIn messages by hand, and how to use Claude in Chrome in your own browser if you choose to. */
export default function LinkedInHelpPage() {
  return (
    <>
      <section className="head pad">
        <h1>Sending your LinkedIn messages</h1>
        <p className="body lede">
          The app writes your LinkedIn messages. You send them from your own account. It never logs in to LinkedIn, opens LinkedIn pages for you,
          or sends anything there.
        </p>
      </section>
      <nav className="toc" aria-label="On this page" style={{ marginTop: 0, borderLeft: 0 }}>
        <a href="#by-hand">
          <span className="n">1</span>
          <span className="t">Send by hand, about 1 minute each</span>
        </a>
        <a href="#chrome">
          <span className="n">2</span>
          <span className="t">Use Claude in Chrome in your browser</span>
        </a>
        <a href="#risks">
          <span className="n">3</span>
          <span className="t">Risks and limits</span>
        </a>
      </nav>

      <section className="pad" style={{ paddingBottom: 40 }}>
        <div className="read">
          <h2 id="by-hand">1. Send by hand</h2>
          <p>Open a lead and approve its LinkedIn message first.</p>
          <ol>
            <li>Click Copy and open LinkedIn. The message is copied and the person&apos;s profile opens in a new tab.</li>
            <li>
              For a first message, click Connect, then Add a note, and paste. LinkedIn notes allow 300 characters, so the drafts stay under that. If
              you are already connected, click Message and paste instead.
            </li>
            <li>For a follow up, click Message and paste.</li>
            <li>Send it, come back to the app, and click I sent it. That starts the clock for the next follow up.</li>
          </ol>
          <p>If a profile was not found, search LinkedIn for the person&apos;s name and company, and check their current job before you send.</p>

          <h2 id="chrome">2. Use Claude in Chrome in your own browser</h2>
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
            <li>Approve the lead&apos;s LinkedIn draft.</li>
            <li>Copy the instruction below, and put in that lead&apos;s profile address and your message.</li>
            <li>Paste it into Claude in the side panel and watch it work. It stops before sending.</li>
            <li>Read the note in LinkedIn, click Send yourself, and mark it sent in the app.</li>
          </ol>
          <span className="prompt" data-testid="chrome-prompt">
            {SAMPLE}
          </span>
          <p>Do one lead at a time. Do not ask it to go through a list of profiles or to send without you.</p>

          <h2 id="risks">3. Risks and limits</h2>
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
            <Link href="/outreach">Back to your leads</Link>
          </p>
        </div>
      </section>
    </>
  );
}
