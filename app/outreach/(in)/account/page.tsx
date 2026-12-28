import { eq } from "drizzle-orm";
import Link from "next/link";
import type { ReactNode } from "react";
import { requireUser } from "@/auth";
import { quickSetups } from "@/db/schema";
import { connectedEmail, connectionState } from "@/lib/google/tokens";
import { canSetUp, ORIGINAL_SETUP, OUTREACH_SIGN_IN } from "@/lib/roles";
import { deleteAllDataAction, disconnectGoogleAction, saveSenderAction, saveTimeZoneAction } from "../../../(app)/settings/actions";
import { deleteWorkspaceAction } from "../start/actions";
import { mayDeleteWorkspace, workspacesOf } from "@/lib/services/workspaces";
import { SaveForm } from "./save-form";

export const metadata = { title: "Account" };

function Row({ title, about, children, danger }: { title: string; about: ReactNode; children: ReactNode; danger?: boolean }) {
  return (
    <section className={danger ? "ac-row ac-delete" : "ac-row"}>
      <div>
        <h2>{title}</h2>
        <p>{about}</p>
      </div>
      <div>{children}</div>
    </section>
  );
}

/** The user's own settings in the user view: sign off, time zone, Gmail, and Delete all my data. */
export default async function AccountPage(props: PageProps<"/outreach/account">) {
  const { db, user, realUser, role, actingAs } = await requireUser(OUTREACH_SIGN_IN);
  const gmailFailed = !!(await props.searchParams).error;
  const [gmail, email, setup] = await Promise.all([
    connectionState(db, user.id),
    connectedEmail(db, user.id),
    actingAs ? db.query.quickSetups.findFirst({ where: eq(quickSetups.userId, user.id), columns: { company: true } }) : undefined,
  ]);
  const connected = gmail === "connected";
  const deletable = role === "admin" && actingAs && (await mayDeleteWorkspace(db, realUser.id, user));
  const mine = role === "admin" && actingAs && user.createdBy === realUser.id;
  // Clients without a sign in address: nobody else can open or delete those workspaces.
  const made = actingAs ? 0 : (await workspacesOf(db, realUser.id)).filter((w) => !w.email).length;
  const client = setup?.company ?? user.name ?? "this client";
  // Some systems list only the older name of a zone, such as Asia/Calcutta. The saved one is always there to pick.
  const zones = [...new Set([...Intl.supportedValuesOf("timeZone"), user.timeZone])].sort();
  return (
    <main className="qs-page">
      <div className="qs-head">
        <h1>{actingAs ? `Account of ${client}` : "Account"}</h1>
      </div>

      <Row title="Sign off" about="Every draft ends with this name, and emails with the signature.">
        <SaveForm action={saveSenderAction} testid="sender-form">
          <label className="qs-field">
            <span>Name</span>
            <input name="name" defaultValue={user.name ?? ""} required maxLength={80} autoComplete="name" />
          </label>
          <label className="qs-field">
            <span>Email signature</span>
            <textarea name="signature" defaultValue={user.signature ?? ""} maxLength={300} rows={3} />
          </label>
        </SaveForm>
      </Row>

      <Row title="Time zone" about={user.dailyRunEnabled ? "New leads arrive at 9 every weekday morning in this time zone." : "Used for the dates and times in the app."}>
        <SaveForm action={saveTimeZoneAction}>
          <label className="qs-field">
            <span className="said">Time zone</span>
            {/* The key makes the browser show the saved zone after the form is reset. */}
            <select key={user.timeZone} name="timeZone" defaultValue={user.timeZone ?? "UTC"}>
              {["UTC", ...zones.filter((z) => z !== "UTC")].map((z) => (
                <option key={z}>{z}</option>
              ))}
            </select>
          </label>
        </SaveForm>
      </Row>

      {!actingAs && (
        <Row title="Gmail" about="Approved emails go to your Gmail drafts. The app never sends one.">
          {gmailFailed && !connected && (
            <p className="qs-stopped" role="alert" style={{ marginBottom: 12 }}>
              Google did not finish connecting. Please try again.
            </p>
          )}
          {connected ? (
            <form action={disconnectGoogleAction} className="ac-end">
              <p>Connected{email ? ` as ${email}` : ""}.</p>
              <button className="qs-btn qs-outline">Disconnect</button>
            </form>
          ) : (
            <div className="ac-end">
              <p>{gmail === "ended" ? "Google has ended the app's access to your Gmail." : "Not connected."}</p>
              <a className="qs-btn qs-go" href="/api/google/connect?for=outreach">
                {gmail === "ended" ? "Connect Gmail again" : "Connect Gmail"}
              </a>
            </div>
          )}
        </Row>
      )}

      {canSetUp(role) && (
        <Row title="Original setup" about="The longer setup, one step at a time.">
          <p style={{ color: "var(--body)" }}>
            <Link href={ORIGINAL_SETUP} data-testid="to-setup">
              Open the setup pages
            </Link>{" "}
            for who to look for, voice, follow ups and daily leads.
          </p>
        </Row>
      )}

      {!actingAs && (
        <Row title="Delete all my data" about="It cannot be undone." danger>
          <form action={deleteAllDataAction} className="ac-form" data-testid="delete-all">
            <input type="hidden" name="from" value="outreach" />
            <p>This removes your leads, drafts, documents, client list, voice, LinkedIn connections and Gmail connection{made > 0 ? `. It also deletes ${made === 1 ? "the 1 client workspace" : `the ${made} client workspaces`} you made without a sign in email` : ""}. You are then signed out.</p>
            <Confirm button="Delete everything" />
          </form>
        </Row>
      )}

      {mine && !deletable && (
        <Row title="Delete this client" about="Only they can do this.">
          <p style={{ color: "var(--body)" }}>{client} has signed in, so this account is theirs now. They can delete it on their own Account page.</p>
        </Row>
      )}

      {deletable && (
        <Row title="Delete this client" about="It cannot be undone." danger>
          <form key={user.id} action={deleteWorkspaceAction} className="ac-form" data-testid="delete-client">
            <input type="hidden" name="workspace" value={user.id} />
            <p>This removes {client} with its documents, client list, leads and drafts, and takes you back to your own workspace.</p>
            <Confirm button="Delete this client" />
          </form>
        </Row>
      )}
    </main>
  );
}

const Confirm = ({ button }: { button: string }) => (
  <div className="ac-end">
    <input name="confirm" required pattern="DELETE" title="Type DELETE in capital letters" placeholder="Type DELETE" aria-label="Type DELETE to confirm" autoComplete="off" />
    <button className="qs-btn">{button}</button>
  </div>
);
