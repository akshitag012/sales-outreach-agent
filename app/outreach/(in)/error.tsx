"use client";

/** Shown when a page of Outreach AI could not load. */
export default function OutreachError({ retry }: { error: unknown; retry: () => void }) {
  return (
    <div className="empty" role="alert">
      <h2>This page did not load</h2>
      <p className="body">Nothing you saved is lost. Try again in a moment.</p>
      <button type="button" className="btn btn-primary" style={{ marginTop: 24 }} onClick={() => retry()}>
        Try again
      </button>
    </div>
  );
}
