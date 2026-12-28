import { redirect } from "next/navigation";
import { auth, signIn, signInPage, testLoginEnabled } from "@/auth";
import { getDb } from "@/db";
import { getUser } from "@/db/queries/users";
import { Button, Card, inputClass } from "@/components/ui";
import { homeFor, OUTREACH_SIGN_IN, roleOf } from "@/lib/roles";

export default async function Landing(props: PageProps<"/">) {
  const params = await props.searchParams;
  const session = await auth();
  if (session?.user?.id) {
    const user = await getUser(await getDb(), session.user.id);
    if (user) redirect(homeFor(roleOf(user.email)));
  }
  // Auth.js sends every sign in that failed at Google here, including those started in Outreach AI.
  if (params.error && (await signInPage()) === OUTREACH_SIGN_IN) redirect(`${OUTREACH_SIGN_IN}?error=1`);

  async function google() {
    "use server";
    await signIn("google", { redirectTo: "/setup" });
  }

  async function testLogin(formData: FormData) {
    "use server";
    await signIn("test-login", {
      email: formData.get("email"),
      name: formData.get("name"),
      redirectTo: "/dashboard",
    });
  }

  return (
    <main className="mx-auto flex w-full max-w-xl flex-1 flex-col justify-center gap-6 px-6 py-16">
      <div>
        <h1 className="text-3xl font-semibold text-zinc-900">Outreach agent</h1>
        <p className="mt-3 text-zinc-600">
          Researched leads, an outreach draft for each in your own voice, and follow
          ups until they reply. You approve everything. Approved emails become Gmail drafts: this
          app never sends a message.
        </p>
      </div>
      {params.deleted === "1" && (
        <p role="status" className="rounded-md bg-green-50 p-3 text-sm text-green-800">
          Your workspace and all of its data were deleted.
        </p>
      )}
      {params.denied === "1" && (
        <p role="alert" className="rounded-md bg-amber-50 p-3 text-sm text-amber-800">
          This email is not on the list of people who can use this app yet. Ask the person who runs it to add you.
        </p>
      )}
      <Card>
        <form action={google}>
          <Button type="submit" className="w-full">
            Sign in with Google
          </Button>
        </form>
        <p className="mt-3 text-xs text-zinc-500">
          Sign in asks only for your name and email. Gmail and Calendar access is requested on
          the next screen, with an explanation of what each is used for.
        </p>
      </Card>
      {testLoginEnabled && (
        <Card title="Test sign in" description="Local and test runs only. Disabled in production.">
          <form action={testLogin} className="flex flex-col gap-3">
            <input name="email" type="email" required placeholder="you@example.com" aria-label="Test email" className={inputClass} />
            <input name="name" placeholder="Name (optional)" aria-label="Test name" className={inputClass} />
            <Button type="submit" variant="secondary">
              Sign in as test user
            </Button>
          </form>
          <p className="mt-3 text-xs text-zinc-500" data-testid="sample-accounts">
            Sample inboxes: <code>portea@acme.test</code> (home healthcare sold to employers, insurers, hospitals and senior
            living), <code>coaching@acme.test</code> (AI workshops for companies, business schools and founder programmes),{" "}
            <code>demo@acme.test</code> (general), or an address starting with <code>empty</code> for no history. Every
            company and person in them is made up.
          </p>
        </Card>
      )}
    </main>
  );
}
