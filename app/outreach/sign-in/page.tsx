import { redirect } from "next/navigation";
import { auth, signIn, testLoginEnabled } from "@/auth";
import { getDb } from "@/db";
import { getUser } from "@/db/queries/users";
import { OUTREACH_HOME } from "@/lib/roles";

export const metadata = { title: "Sign in" };

const STEPS = [
  ["Read each lead", "Every lead names a person, the reason to write to them now, and the page it came from."],
  ["Say if it is a good fit", "Your answer and your notes decide what the next search looks for."],
  ["Approve the draft", "Approved emails go to your own Gmail drafts. Nothing is sent without you."],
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
    <main className="frame enter">
      <section className="enter-main pad">
        <p className="mark-word">
          Outreach <span className="blue">AI</span>
        </p>
        <h1>Your leads, with a draft for each one</h1>
        {params.deleted === "1" && (
          <p className="ok" style={{ marginTop: 24 }} role="status" data-testid="deleted">
            Your data is deleted and you are signed out.
          </p>
        )}
        {problem && (
          <p className="flag" style={{ marginTop: 24 }} role="alert" data-testid="sign-in-problem">
            {problem}
          </p>
        )}
        <form action={google}>
          <button className="btn btn-primary" data-testid="google-sign-in">
            Sign in with Google
          </button>
        </form>
        <p className="body enter-note">Signing in shares only your name and email. You connect Gmail later, from inside.</p>
        {testLoginEnabled && (
          <form action={testLogin} className="enter-test">
            <p className="mono-sm muted">Test sign in, local runs only</p>
            <input name="email" type="email" required className="field" placeholder="you@example.com" aria-label="Test email" />
            <button className="btn btn-quiet btn-sm">Sign in as test user</button>
          </form>
        )}
      </section>
      <ol className="enter-steps">
        {STEPS.map(([title, text], i) => (
          <li key={title}>
            <span className="mono blue">{String(i + 1).padStart(2, "0")}</span>
            <h2>{title}</h2>
            <p className="body">{text}</p>
          </li>
        ))}
      </ol>
    </main>
  );
}
