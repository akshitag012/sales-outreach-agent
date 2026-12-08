import { Dictate } from "@/components/dictate";
import { requireUser } from "@/auth";
import { Button, Card, PageHeader, inputClass } from "@/components/ui";
import { getStrategy, getStrategyOrDefault } from "@/lib/services/strategy";
import { acceptDefaultsAction, saveStrategyAction } from "./actions";

export default async function StrategyPage(props: PageProps<"/strategy">) {
  const { db, user } = await requireUser();
  const params = await props.searchParams;
  const [saved, steps] = await Promise.all([getStrategy(db, user.id), getStrategyOrDefault(db, user.id)]);
  return (
    <>
      <PageHeader
        title="Follow up strategy"
        description="If a lead does not reply, the app drafts up to 3 follow ups for your approval. Each refers back to your first email and adds one new point."
      />
      {params.saved === "1" && <p className="mb-4 rounded-md bg-green-50 p-3 text-sm text-green-800">Strategy saved.</p>}
      {params.error === "1" && (
        <p className="mb-4 rounded-md bg-red-50 p-3 text-sm text-red-800">
          Each step needs a purpose and a delay between 1 and 90 days.
        </p>
      )}
      {saved.length === 0 && (
        <Card className="mb-6" title="Defaults" description="Social proof after 3 days, a new value proposition after 7, top objections after 14.">
          <form action={acceptDefaultsAction}>
            <Button type="submit" variant="secondary">Accept the defaults</Button>
          </form>
        </Card>
      )}
      <form action={saveStrategyAction} className="flex flex-col gap-4">
        {steps.map((s) => (
          <Card key={s.stepNumber} title={`Follow up ${s.stepNumber}`}>
            <div className="grid gap-3 md:grid-cols-[10rem_1fr]">
              <label className="flex flex-col gap-1 text-sm">
                <span>Days after the previous touch</span>
                <input
                  name={`delay${s.stepNumber}`}
                  type="number"
                  min={1}
                  max={90}
                  required
                  defaultValue={s.delayDays}
                  className={inputClass}
                  aria-label={`Follow up ${s.stepNumber} delay in days`}
                />
              </label>
              <label className="flex flex-col gap-1 text-sm">
                <span>What this follow up should do</span>
                <Dictate>
                  <textarea
                    name={`purpose${s.stepNumber}`}
                    rows={2}
                    required
                    defaultValue={s.purpose}
                    className={inputClass}
                    aria-label={`Follow up ${s.stepNumber} purpose`}
                  />
                </Dictate>
              </label>
            </div>
          </Card>
        ))}
        <div>
          <Button type="submit">Save strategy</Button>
        </div>
      </form>
    </>
  );
}
