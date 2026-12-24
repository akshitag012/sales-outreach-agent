/**
 * The instruction a user can paste into Claude in Chrome, in their own browser, to fill in a LinkedIn note.
 * The app never runs it: it is text the user copies. It always stops before sending, so the user clicks Send.
 */
export function chromePrompt(o: { profileUrl: string | null; name: string | null; company: string; firstTouch: boolean; message: string }) {
  const who = o.profileUrl ? `Open ${o.profileUrl}` : `Search LinkedIn for ${o.name ?? "the right person"} at ${o.company} and open their profile`;
  const how = o.firstTouch
    ? "Click Connect, then Add a note. If we are already connected, click Message instead."
    : "Click Message.";
  return [
    `${who}.`,
    how,
    "Paste this text exactly, without changing a word:",
    "",
    o.message,
    "",
    "Stop before clicking Send and tell me it is ready. Do not click Send, and do not open any other profile.",
  ].join("\n");
}
