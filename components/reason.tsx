import { reasonOf } from "@/lib/claims";

/** R2: why this lead was chosen. The sourced part carries its link and date; what the app concluded from it is marked Guess. */
export function Reason({ lead }: { lead: { reason: string | null; reasonGuess: string | null; reasonUrl: string | null; reasonDate: string | null } }) {
  const { fact, guess } = reasonOf(lead);
  return (
    <>
      {fact && (
        <p data-testid="reason-fact">
          {fact}{" "}
          {lead.reasonUrl && (
            <a href={lead.reasonUrl} target="_blank" rel="noreferrer" className="text-xs text-zinc-500 underline">
              Source{lead.reasonDate ? `, ${lead.reasonDate}` : ""}
            </a>
          )}
        </p>
      )}
      {guess && (
        <p className="mt-1 text-zinc-600" data-testid="reason-guess">
          {guess} <span className="rounded bg-amber-50 px-1 text-xs text-amber-800">Guess</span>
        </p>
      )}
    </>
  );
}
