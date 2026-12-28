import { requireUser } from "@/auth";
import { OUTREACH_SIGN_IN } from "@/lib/roles";
import { connectionCount } from "@/lib/services/connections";
import { ConnectionsUpload } from "./upload";

export const metadata = { title: "Warm paths" };

/** Where the user adds their own LinkedIn connections export. Nothing is read from LinkedIn by the app. */
export default async function WarmPage() {
  const { db, user } = await requireUser(OUTREACH_SIGN_IN);
  const count = await connectionCount(db, user.id);
  return (
    <>
      <section className="head pad">
        <h1>See who you know at each company</h1>
        <p className="body lede">
          Add your LinkedIn connections once, and every lead shows the people you know there. Next to each lead you can also see who you have
          emailed at that company, and add a name the drafts can mention.
        </p>
      </section>
      <section className="pad rule" style={{ paddingTop: 20, paddingBottom: 40 }}>
        <div className="read">
          <h2 style={{ marginTop: 0 }}>1. Download your connections from LinkedIn</h2>
          <ol>
            <li>
              On LinkedIn, open <strong>Settings</strong>, then <strong>Data privacy</strong>, then <strong>Get a copy of your data</strong>.
            </li>
            <li>
              Choose <strong>Want something in particular?</strong>, tick <strong>Connections</strong> only, and click <strong>Request archive</strong>.
            </li>
            <li>LinkedIn emails you a link, usually within 10 minutes. Download the file and unzip it if it is a zip.</li>
          </ol>
          <h2>2. Upload Connections.csv</h2>
          <p>
            The app keeps each connection&apos;s name, company, title and the date you connected, and uses them only to match your leads. A new
            upload replaces the old one. Delete all my data removes them.
          </p>
        </div>
        <ConnectionsUpload count={count} />
      </section>
    </>
  );
}
