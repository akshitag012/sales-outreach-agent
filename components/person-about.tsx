import type { AboutLine } from "@/lib/types";

/** R2, R5: the contact's LinkedIn link (or that none was found) and "About {name}", every line with its source or Guess. */
export function LinkedInLink({ url, about }: { url: string | null; about: AboutLine[] | null }) {
  if (url) {
    return (
      <a href={url} target="_blank" rel="noreferrer" className="text-xs underline" data-testid="linkedin-profile">
        LinkedIn profile
      </a>
    );
  }
  // Older leads never ran the profile step, so say nothing rather than "not found".
  if (!about) return null;
  return (
    <span className="text-xs text-zinc-400" data-testid="linkedin-not-found">
      LinkedIn not found
    </span>
  );
}

export function AboutPerson({ name, about, heading = true }: { name: string | null; about: AboutLine[] | null; heading?: boolean }) {
  if (!about || about.length === 0) return null;
  return (
    <div className="text-xs text-zinc-600" data-testid="person-about">
      {heading && <p className="font-medium text-zinc-700">About {name?.split(" ")[0] ?? "this person"}</p>}
      <ul className="mt-1 flex flex-col gap-1">
        {about.map((a, i) => (
          <li key={i} data-testid="about-line">
            {a.text}{" "}
            {a.guess ? (
              <span className="rounded bg-amber-50 px-1 text-amber-800">Guess</span>
            ) : (
              a.url && (
                <a href={a.url} target="_blank" rel="noreferrer" className="text-zinc-500 underline">
                  Source{a.date ? `, ${a.date}` : ""}
                </a>
              )
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
