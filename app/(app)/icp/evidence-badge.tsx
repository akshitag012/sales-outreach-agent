import { Badge } from "@/components/ui";
import type { EvidenceRef } from "@/lib/types";

export function EvidenceBadge({ evidence }: { evidence: EvidenceRef }) {
  if (evidence.type === "guess") return <Badge tone="amber">Guess</Badge>;
  if (evidence.type === "answer") return <Badge tone="blue">{evidence.label ?? "Your answer"}</Badge>;
  return <Badge tone="green">Client: {evidence.label ?? "client"}</Badge>;
}
