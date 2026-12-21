/** Who may sign in: ALLOWED_EMAILS holds emails and @domains, separated by commas. Empty or "*" lets everyone in. */
export function mayUseApp(email: string | null | undefined, allowed = process.env.ALLOWED_EMAILS): boolean {
  if (!email) return false;
  const list = (allowed ?? "").split(",").map((e) => e.trim().toLowerCase()).filter(Boolean);
  if (list.length === 0 || list.includes("*")) return true;
  const e = email.toLowerCase();
  return list.includes(e) || list.includes(e.slice(e.lastIndexOf("@")));
}
