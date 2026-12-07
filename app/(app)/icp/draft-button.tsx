"use client";

import { useState, useTransition } from "react";
import { Button } from "@/components/ui";
import { draftIcpAction } from "./actions";

export function DraftButton({ disabled }: { disabled?: boolean }) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string>();
  return (
    <>
      <Button
        type="button"
        disabled={disabled || pending}
        onClick={() =>
          start(async () => {
            const res = await draftIcpAction([]);
            if (res.error) setError(res.error);
          })
        }
      >
        {pending ? "Drafting your ICP..." : "Draft my ICP"}
      </Button>
      {error && <span className="text-sm text-red-700">{error}</span>}
    </>
  );
}
