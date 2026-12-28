"use client";

import { useState, type ReactNode } from "react";
import { useFormStatus } from "react-dom";
import { Icon } from "../start/icons";

/** A form that says when it has saved. */
export function SaveForm({ action, children, testid }: { action: (fd: FormData) => Promise<void>; children: ReactNode; testid?: string }) {
  const [saved, setSaved] = useState(false);
  return (
    <form
      className="ac-form"
      action={async (fd) => {
        await action(fd);
        setSaved(true);
      }}
      onChange={() => setSaved(false)}
      data-testid={testid}
    >
      {children}
      <div className="ac-end">
        <SaveButton />
        <span className="qs-saved" role="status">
          {saved && (
            <>
              <Icon name="yes" size={12} />
              Saved
            </>
          )}
        </span>
      </div>
    </form>
  );
}

function SaveButton() {
  const { pending } = useFormStatus();
  return (
    <button className="qs-btn qs-outline" disabled={pending}>
      {pending ? "Saving" : "Save"}
    </button>
  );
}
