"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { importConnectionsAction } from "../actions";
import { tried } from "../tried";

export function ConnectionsUpload({ count }: { count: number }) {
  const router = useRouter();
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  return (
    <form
      action={(fd) =>
        start(async () => {
          const r = await tried(() => importConnectionsAction(fd));
          if (r.error !== undefined) setStatus({ ok: false, text: r.error });
          else {
            setStatus({ ok: true, text: `Added ${r.count.toLocaleString("en-IN")} connections. Each lead now shows who you know there.` });
            router.refresh();
          }
        })
      }
      className="notice"
      style={{ marginTop: 16, maxWidth: 680, boxSizing: "border-box", alignItems: "flex-end" }}
    >
      <div style={{ flex: 1, minWidth: 260 }}>
        <label className="lbl" htmlFor="conn-file">
          {count ? `${count.toLocaleString("en-IN")} connections saved. Upload a newer file to replace them.` : "Connections.csv"}
        </label>
        <input id="conn-file" name="file" type="file" accept=".csv,text/csv" className="field" data-testid="conn-file" />
      </div>
      <button className="btn btn-primary" disabled={pending} data-testid="conn-upload">
        {pending ? "Reading the file" : "Upload"}
      </button>
      {status && (
        <p className={status.ok ? "ok" : "flag"} style={{ flexBasis: "100%" }} role="status" data-testid="conn-status">
          {status.text}
        </p>
      )}
    </form>
  );
}
