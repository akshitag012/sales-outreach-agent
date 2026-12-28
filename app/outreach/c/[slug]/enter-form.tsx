"use client";

import { useActionState } from "react";
import { enterLinkAction } from "./actions";

export function EnterForm({ slug }: { slug: string }) {
  const [state, action, pending] = useActionState(enterLinkAction.bind(null, slug), {});
  return (
    <form action={action} className="ac-form" data-testid="client-door">
      <label className="qs-field">
        <span>Password</span>
        <input name="password" type="password" required autoFocus autoComplete="current-password" maxLength={200} aria-describedby={state.error ? "door-problem" : undefined} />
      </label>
      {state.error && (
        <p className="qs-stopped" id="door-problem" role="alert" data-testid="door-problem">
          {state.error}
        </p>
      )}
      <button className="qs-btn qs-go" disabled={pending}>
        {pending ? "Opening" : "Open the leads"}
      </button>
    </form>
  );
}
