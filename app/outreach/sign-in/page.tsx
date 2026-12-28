import { redirect } from "next/navigation";
import { auth, signIn, testLoginEnabled } from "@/auth";
import { getDb } from "@/db";
import { getUser } from "@/db/queries/users";
import { OUTREACH_HOME } from "@/lib/roles";
import { RELATION_LABELS, type ClientRelation } from "@/lib/types";
import { Icon, RelationIcon } from "../(in)/start/icons";

export const metadata = { title: "Sign in" };

const LIST: [string, ClientRelation][] = [
  ["Acme Burgers", "current"],
  ["Copperleaf Bank", "talking"],
  ["Helio Health", "past"],
];

/** What the app does, in three steps, each next to a small picture of it. The companies are made up. */
const STEPS = [
  {
    title: "Add what you know",
    text: "Proposals, a client list, notes from a call. Your email too, if you like.",
    show: (
      <div className="in-files">
        <span data-source="documents">
          <i className="qs-mark">PDF</i>
          Proposal
        </span>
        <span data-source="documents">
          <i className="qs-mark">XLS</i>
          Client list
        </span>
        <span data-source="notes">
          <i className="qs-mark">
            <Icon name="pen" />
          </i>
          Call notes
        </span>
      </div>
    ),
  },
  {
    title: "Check who we look for",
    text: "Your clients are sorted by how you work with them. We look for companies like these.",
    show: LIST.map(([company, relation]) => (
      <div key={company} className="in-card" data-relation={relation}>
        <span className="in-tone">
          <RelationIcon relation={relation} size={16} />
        </span>
        <span>
          <b>{company}</b>
          <small>{RELATION_LABELS[relation]}</small>
        </span>
      </div>
    )),
  },
  {
    title: "Approve each draft",
    text: "Every lead says which client it is like and why to write now. Approved emails go to your own Gmail drafts, and you send them.",
    show: (
      <>
        <div className="in-card in-lead">
          <span className="in-tone" data-kind="expansion">
            New sites
          </span>
          <span>
            <b>Bluefin Cafes</b>
            <small>Opening 12 cafes this year</small>
          </span>
        </div>
        <p className="in-like" data-relation="current">
          Like <b>Acme Burgers</b>, which you work with now.
        </p>
      </>
    ),
  },
];

/** The way in to Outreach AI, separate from the setup pages' sign in. */
export default async function OutreachSignIn(props: PageProps<"/outreach/sign-in">) {
  const params = await props.searchParams;
  const problem =
    params.denied === "1"
      ? "This email is not on the list of people who can use Outreach AI yet. Ask the person who runs it to add you."
      : params.error
        ? "Google did not finish signing you in. Please try again."
        : null;
  const session = await auth();
  if (session?.user?.id && (await getUser(await getDb(), session.user.id))) redirect(OUTREACH_HOME);

  async function google() {
    "use server";
    await signIn("google", { redirectTo: OUTREACH_HOME });
  }
  async function testLogin(formData: FormData) {
    "use server";
    await signIn("test-login", { email: formData.get("email"), name: formData.get("name"), redirectTo: OUTREACH_HOME });
  }

  return (
    <main className="frame in">
      <section className="in-main">
        <p className="in-mark">
          <span className="hd-mark">
            Outreach<b>AI</b>
          </span>
        </p>
        <div className="in-door">
          <h1>Find companies like the clients you already have</h1>
          <p>Each lead comes with the reason it was picked and a draft for you to approve.</p>
          {params.deleted === "1" && (
            <p className="in-say" role="status" data-testid="deleted">
              Your data is deleted and you are signed out.
            </p>
          )}
          {problem && (
            <p className="in-say" role="alert" data-testid="sign-in-problem">
              {problem}
            </p>
          )}
          <form action={google}>
            <button className="qs-btn qs-go" data-testid="google-sign-in">
              Sign in with Google
            </button>
          </form>
          <p className="in-note">Signing in shares only your name and email. Connecting Gmail is a separate step, and it is up to you.</p>
        </div>
        {testLoginEnabled && (
          <form action={testLogin} className="in-test">
            <p>Test sign in, local runs only</p>
            <input name="email" type="email" required placeholder="you@example.com" aria-label="Test email" />
            <button className="qs-btn qs-outline qs-sm">Sign in as test user</button>
          </form>
        )}
      </section>
      <ol className="in-steps">
        {STEPS.map((s, i) => (
          <li key={s.title}>
            <div className="in-text">
              <span className="in-n">{i + 1}</span>
              <h2>{s.title}</h2>
              <p>{s.text}</p>
            </div>
            <div className="in-show" aria-hidden="true">
              {s.show}
            </div>
          </li>
        ))}
      </ol>
    </main>
  );
}
