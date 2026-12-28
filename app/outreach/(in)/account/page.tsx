import Link from "next/link";
import { requireUser } from "@/auth";
import { isConnected } from "@/lib/google/tokens";
import { canSetUp, OUTREACH_SIGN_IN } from "@/lib/roles";
import { deleteAllDataAction, disconnectGoogleAction, saveSenderAction, saveTimeZoneAction } from "../../../(app)/settings/actions";

export const metadata = { title: "Account" };

/** The user's own settings in the user view: sign off, time zone, Gmail, and Delete all my data. */
export default async function AccountPage(props: PageProps<"/outreach/account">) {
  const { db, user, role, actingAs } = await requireUser(OUTREACH_SIGN_IN);
  const gmailFailed = !!(await props.searchParams).error;
  const connected = await isConnected(db, user.id);
  const zones = Intl.supportedValuesOf("timeZone");
  return (
    <>
      <section className="head pad">
        <p className="mono muted">Account</p>
        <h1>Your details</h1>
      </section>
      <section className="pad rule" style={{ paddingTop: 40, paddingBottom: 96 }}>
        <div className="read" style={{ display: "flex", flexDirection: "column", gap: 48 }}>
          <form action={saveSenderAction} data-testid="sender-form">
            <p className="mono blue">Sign off</p>
            <p>Every draft ends with your name, and emails with your signature.</p>
            <label className="lbl mono-sm" htmlFor="name" style={{ marginTop: 20 }}>
              Name
            </label>
            <input id="name" name="name" className="field" defaultValue={user.name ?? ""} required maxLength={80} />
            <label className="lbl mono-sm" htmlFor="signature" style={{ marginTop: 16 }}>
              Email signature
            </label>
            <textarea id="signature" name="signature" className="field" defaultValue={user.signature ?? ""} maxLength={300} style={{ minHeight: 90 }} />
            <button className="btn btn-primary" style={{ marginTop: 16 }}>
              Save
            </button>
          </form>

          <form action={saveTimeZoneAction}>
            <p className="mono blue">Time zone</p>
            <p>New leads arrive at 9 in the morning here.</p>
            <div className="row" style={{ marginTop: 16 }}>
              <select name="timeZone" className="field" defaultValue={user.timeZone ?? "UTC"} style={{ flex: 1, minWidth: 240 }}>
                {["UTC", ...zones.filter((z) => z !== "UTC")].map((z) => (
                  <option key={z}>{z}</option>
                ))}
              </select>
              <button className="btn btn-soft">Save</button>
            </div>
          </form>

          {!actingAs && (
            <div>
              <p className="mono blue">Gmail</p>
              {gmailFailed && !connected && (
                <p className="flag" role="alert" style={{ marginTop: 12 }}>
                  Google did not finish connecting. Please try again.
                </p>
              )}
              {connected ? (
                <form action={disconnectGoogleAction} className="row spread" style={{ marginTop: 12 }}>
                  <p style={{ marginTop: 0 }}>Connected. Approved emails go to your Gmail drafts.</p>
                  <button className="btn btn-quiet">Disconnect</button>
                </form>
              ) : (
                <div className="row spread" style={{ marginTop: 12 }}>
                  <p style={{ marginTop: 0 }}>Not connected.</p>
                  <a className="btn btn-primary" href="/api/google/connect?for=outreach">
                    Connect Gmail
                  </a>
                </div>
              )}
            </div>
          )}

          {canSetUp(role) && (
            <div>
              <p className="mono blue">Setup</p>
              <p>
                <Link href="/setup" data-testid="to-setup">
                  Open the setup pages
                </Link>{" "}
                for who to look for, voice, follow ups and daily leads.
              </p>
            </div>
          )}

          {!actingAs && (
            <form action={deleteAllDataAction} className="callout warn" data-testid="delete-all">
              <input type="hidden" name="from" value="outreach" />
              <p className="mono" style={{ color: "var(--warn)", marginTop: 0 }}>
                Delete all my data
              </p>
              <p>
                This removes your leads, drafts, voice, LinkedIn connections and Gmail connection, and signs you out. It cannot be undone. Type DELETE
                to confirm.
              </p>
              <div className="row" style={{ marginTop: 12 }}>
                <input name="confirm" className="field" style={{ maxWidth: 200 }} aria-label="Type DELETE to confirm" />
                <button className="btn btn-line">Delete everything</button>
              </div>
            </form>
          )}
        </div>
      </section>
    </>
  );
}
