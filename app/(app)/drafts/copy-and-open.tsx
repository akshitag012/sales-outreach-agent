"use client";

import { useState } from "react";
import { Button } from "@/components/ui";

/**
 * T6: copies the approved message and opens the lead's LinkedIn profile in a new tab.
 * The user pastes and sends it themselves; the app never loads or automates LinkedIn.
 */
export function CopyAndOpen({ text, url, company }: { text: string; url: string; company: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <Button
      type="button"
      aria-label={`Copy and open LinkedIn for ${company}`}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setCopied(true);
        } catch {
          setCopied(false);
        }
        window.open(url, "_blank", "noopener,noreferrer");
      }}
    >
      {copied ? "Copied, paste it in LinkedIn" : "Copy and open"}
    </Button>
  );
}
