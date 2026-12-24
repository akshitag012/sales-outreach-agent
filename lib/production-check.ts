/** What a production deployment needs. The build fails with this list, so a half configured site never goes live. */
type Env = Record<string, string | undefined>;

const bytes = (v: string) => Buffer.from(v, "base64").length;

/** One line per problem, naming the variable and never its value. */
export function productionProblems(env: Env): string[] {
  const out: string[] = [];
  const need = (name: string, why: string) => {
    if (!env[name]?.trim()) out.push(`${name} is missing: ${why}`);
  };
  if (!/^postgres(ql)?:\/\//.test(env.DATABASE_URL ?? "")) out.push("DATABASE_URL must be the hosted Postgres address (postgresql://...). An embedded database is lost on every deploy");
  need("AUTH_SECRET", "it signs the login cookie");
  if (!/^https:\/\/(?!localhost)/.test(env.AUTH_URL ?? "")) out.push("AUTH_URL must be the public https address of the app");
  need("AUTH_GOOGLE_ID", "Google sign in and Gmail");
  need("AUTH_GOOGLE_SECRET", "Google sign in and Gmail");
  if (bytes(env.ENCRYPTION_KEY ?? "") !== 32) out.push("ENCRYPTION_KEY must be 32 random bytes in base64: it protects the stored Google tokens");
  if (env.SELF_SETUP !== "1") need("ADMIN_EMAILS", "who sets up each user's workspace. Without it no one can, unless SELF_SETUP=1 lets every user set up their own");
  need("ALLOWED_EMAILS", 'who may sign in, because every user spends your model credit. Use "*" to open it to everyone');
  need("INNGEST_EVENT_KEY", "research runs last longer than one request may");
  need("INNGEST_SIGNING_KEY", "it stops strangers from starting jobs");
  const providers = Object.entries(env).filter(([k, v]) => /^LLM_PROVIDER/.test(k) && v).map(([, v]) => v);
  if (env.LLM_PROVIDER !== "openrouter" || providers.includes("anthropic")) need("ANTHROPIC_API_KEY", "at least one step uses Claude");
  if (providers.includes("openrouter")) need("OPENROUTER_API_KEY", "at least one step uses OpenRouter");
  for (const name of ["USE_FIXTURES", "AUTH_TEST_LOGIN"]) if (env[name] === "1") out.push(`${name} is on: it is for tests and demos only`);
  return out;
}
