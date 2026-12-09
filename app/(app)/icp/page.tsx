import Link from "next/link";
import { requireUser } from "@/auth";
import { AutoRefresh } from "@/components/auto-refresh";
import { Badge, Button, Card, PageHeader } from "@/components/ui";
import { getCurrentIcp } from "@/db/queries/scoped";
import { isConnected } from "@/lib/google/tokens";
import { MIN_CLIENTS_FOR_DRAFT, emptySections, getDraft, listClients, listVersions } from "@/lib/services/icp";
import { ICP_SECTION_LABELS, type ContactLine, type IcpSections } from "@/lib/types";
import { startDiscoveryAction, toggleClientAction } from "./actions";
import { DraftButton } from "./draft-button";
import { EvidenceBadge } from "./evidence-badge";
import { IcpEditor } from "./icp-editor";

const EVIDENCE_LABELS = {
  proposal: "Proposal",
  invoice: "Invoice",
  signed_document: "Signed document",
  repeat_meetings: "Repeat meetings",
  other: "Other",
} as const;

export default async function IcpPage(props: PageProps<"/icp">) {
  const { db, user } = await requireUser();
  const params = await props.searchParams;
  const step = typeof params.step === "string" ? params.step : undefined;

  if (!(await isConnected(db, user.id))) {
    return (
      <>
        <PageHeader title="Ideal customer profile" />
        <Card title="Connect Gmail and Calendar first" description="Your ICP is drafted from the clients found in your own mail and meetings.">
          <Link href="/connect" className="text-sm underline">Go to the connect screen</Link>
        </Card>
      </>
    );
  }

  const [clientRows, draft, current, versions] = await Promise.all([
    listClients(db, user.id),
    getDraft(db, user.id),
    getCurrentIcp(db, user.id),
    listVersions(db, user.id),
  ]);

  const header = (
    <PageHeader
      title="Ideal customer profile"
      description="Drafted from the clients in your Gmail and Calendar. Every line shows its evidence or is marked as a guess. Correct anything, then save."
    />
  );

  if (user.discoveryStatus === "idle" || (user.discoveryStatus === "failed" && clientRows.length === 0 && !current)) {
    return (
      <>
        {header}
        <Card
          title="Find your clients"
          description="Searches the last 12 months of Gmail and Calendar for proposals, invoices, signed documents and repeat meetings."
        >
          {user.discoveryStatus === "failed" && (
            <p className="mb-3 text-sm text-red-700">Discovery failed: {user.discoveryError}</p>
          )}
          <form action={startDiscoveryAction}>
            <Button type="submit">Find my clients</Button>
          </form>
        </Card>
      </>
    );
  }

  if (user.discoveryStatus === "running") {
    return (
      <>
        {header}
        <AutoRefresh />
        <Card title="Looking through your mail and calendar..." description="This usually takes under a minute." />
      </>
    );
  }

  // A saved ICP is shown read only unless the user asks to edit.
  if (current && !draft && step !== "edit" && step !== "clients") {
    return (
      <>
        {header}
        {params.saved === "1" && (
          <p className="mb-4 rounded-md bg-green-50 p-3 text-sm text-green-800">ICP saved as version {current.version}.</p>
        )}
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <Badge>Version {current.version}</Badge>
          <span className="text-sm text-zinc-500">
            {versions.length} saved version{versions.length === 1 ? "" : "s"}. Research runs record the version they used.
          </span>
          <Link href="/icp?step=edit" className="ml-auto text-sm underline">Edit ICP</Link>
          <Link href="/icp?step=clients" className="text-sm underline">Review clients</Link>
        </div>
        <IcpView sections={current.sections} />
      </>
    );
  }

  const kept = clientRows.filter((c) => c.kept);

  // I5: fewer than 5 clients found means a questionnaire with the same six sections.
  if (clientRows.length < MIN_CLIENTS_FOR_DRAFT && !draft) {
    return (
      <>
        {header}
        <Card
          className="mb-6"
          title="Tell us about your customers"
          description={`We found ${clientRows.length} client${clientRows.length === 1 ? "" : "s"} in your mail, which is not enough to draft from. Fill in the six sections below; your answers are the evidence.`}
        />
        <div data-testid="questionnaire">
          <IcpEditor initial={current?.sections ?? emptySections()} gapQuestions={[]} source="questionnaire" canRedraft={false} />
        </div>
      </>
    );
  }

  if (step === "edit" && current && !draft) {
    return (
      <>
        {header}
        <IcpEditor initial={current.sections} gapQuestions={current.gapQuestions} source={current.source} canRedraft={false} />
      </>
    );
  }

  if (!draft || step === "clients") {
    return (
      <>
        {header}
        <Card
          title={`Clients found (${kept.length} kept of ${clientRows.length})`}
          description="Remove any client you would not want more of. The ICP is drafted from the ones you keep."
        >
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-zinc-500">
                <th className="py-2">Company</th>
                <th>Evidence</th>
                <th>Details</th>
                <th />
              </tr>
            </thead>
            <tbody data-testid="client-list">
              {clientRows.map((c) => (
                <tr key={c.id} className={`border-t border-zinc-100 ${c.kept ? "" : "text-zinc-400 line-through"}`}>
                  <td className="py-2 font-medium">
                    {c.company}
                    {c.domain && <span className="ml-2 text-xs text-zinc-500">{c.domain}</span>}
                  </td>
                  <td>{EVIDENCE_LABELS[c.evidenceType]}</td>
                  <td>
                    {c.evidenceUrl ? (
                      <a href={c.evidenceUrl} target="_blank" rel="noreferrer" className="underline">
                        {c.evidenceNote ?? "Open"}
                      </a>
                    ) : (
                      c.evidenceNote
                    )}
                  </td>
                  <td className="text-right">
                    <form action={toggleClientAction}>
                      <input type="hidden" name="clientId" value={c.id} />
                      <input type="hidden" name="kept" value={String(!c.kept)} />
                      <button className="text-xs underline" aria-label={`${c.kept ? "Remove" : "Restore"} ${c.company}`}>
                        {c.kept ? "Remove" : "Restore"}
                      </button>
                    </form>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="mt-4 flex items-center gap-3">
            <DraftButton disabled={kept.length < MIN_CLIENTS_FOR_DRAFT} />
            {kept.length < MIN_CLIENTS_FOR_DRAFT && (
              <span className="text-sm text-zinc-500">Keep at least {MIN_CLIENTS_FOR_DRAFT} clients to draft.</span>
            )}
            <form action={startDiscoveryAction} className="ml-auto">
              <button className="text-sm underline">Search again</button>
            </form>
          </div>
        </Card>
      </>
    );
  }

  return (
    <>
      {header}
      <div className="mb-4 flex gap-3 text-sm">
        <Badge tone="amber">Draft</Badge>
        <Link href="/icp?step=clients" className="underline">Back to clients</Link>
      </div>
      <IcpEditor key={draft.id} initial={draft.sections} gapQuestions={draft.gapQuestions} source="discovery" canRedraft />
    </>
  );
}

function IcpView({ sections }: { sections: IcpSections }) {
  return (
    <div className="grid gap-4 md:grid-cols-2">
      {(Object.keys(ICP_SECTION_LABELS) as (keyof IcpSections)[]).map((k) => (
        <Card key={k} title={ICP_SECTION_LABELS[k]}>
          <ul className="flex flex-col gap-2 text-sm">
            {sections[k].map((l, i) => (
              <li key={i} className="flex items-start justify-between gap-3">
                <span>
                  {k === "whoToContact" ? (
                    <>
                      <strong>{(l as ContactLine).title}</strong>: {(l as ContactLine).subPersona}, cares about{" "}
                      {(l as ContactLine).caresAbout}
                    </>
                  ) : (
                    l.text
                  )}
                </span>
                <EvidenceBadge evidence={l.evidence} />
              </li>
            ))}
            {sections[k].length === 0 && <li className="text-zinc-400">Nothing yet</li>}
          </ul>
        </Card>
      ))}
    </div>
  );
}
