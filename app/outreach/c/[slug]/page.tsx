import Link from "next/link";
import { redirect } from "next/navigation";
import { auth, clientVisit } from "@/auth";
import { getDb } from "@/db";
import { getUser } from "@/db/queries/users";
import { OUTREACH_HOME } from "@/lib/roles";
import { linkBySlug } from "@/lib/services/client-link";
import { EnterForm } from "./enter-form";

export const metadata = { title: "Your leads" };

/** Where a client's private link leads: it asks for the password, and then opens their leads. */
export default async function ClientDoor(props: PageProps<"/outreach/c/[slug]">) {
  const { slug } = await props.params;
  const db = await getDb();
  const [link, visit, session] = [await linkBySlug(db, slug), await clientVisit(), await auth()];
  if (link && visit && !("ended" in visit) && visit.slug === slug) redirect(OUTREACH_HOME);
  const signedIn = session?.user?.id ? await getUser(db, session.user.id) : null;
  return (
    <main className="frame in in-client">
      <section className="in-main">
        <p className="in-mark">
          <span className="hd-mark">
            Outreach<b>AI</b>
          </span>
        </p>
        <div className="in-door">
          {!link ? (
            <>
              <h1>This link does not work</h1>
              <p>It may have been turned off, or part of the address is missing. Ask the person who sent it for a new one.</p>
            </>
          ) : signedIn ? (
            <>
              <h1>Leads for {link.company}</h1>
              <p data-testid="door-signed-in">You are signed in as {signedIn.email}, so this browser shows your own account. To see what your client sees, open this address in a private window.</p>
              <p>
                <Link href={OUTREACH_HOME}>Go to your leads</Link>
              </p>
            </>
          ) : (
            <>
              <h1>Leads for {link.company}</h1>
              <p>Companies picked for you, each with a draft to approve. Nothing is sent without you.</p>
              <EnterForm slug={slug} />
              <p className="in-note">The password came with this link. This browser stays open for 30 days.</p>
            </>
          )}
        </div>
      </section>
    </main>
  );
}
