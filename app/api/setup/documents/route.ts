import { NextResponse, type NextRequest } from "next/server";
import { auth, requireUser } from "@/auth";
import { enqueue } from "@/lib/jobs";
import { OUTREACH_SIGN_IN } from "@/lib/roles";
import { reasonForLog } from "@/lib/log";
import { TooManyFilesError } from "@/lib/services/quick-setup";
import { addPdfPart, dropUpload, UploadError } from "@/lib/services/setup-upload";
import { PART_BYTES } from "@/lib/setup/limits";

/** Without Inngest the document is read after the response, inside this request's time. */
export const maxDuration = 120;

const say = (error: string, status: number) => NextResponse.json({ error }, { status });

/** Only the app's own pages may add files. A browser always sends Origin with a POST or DELETE. */
function fromHere(req: NextRequest) {
  const origin = req.headers.get("origin");
  if (!origin || !URL.canParse(origin)) return false;
  const { host } = new URL(origin);
  return host === (req.headers.get("x-forwarded-host") ?? req.headers.get("host"));
}

/** The body, or null as soon as it is longer than one part. */
async function readPart(req: NextRequest): Promise<Uint8Array | null> {
  if (Number(req.headers.get("content-length") ?? 0) > PART_BYTES) return null;
  const parts: Uint8Array[] = [];
  let size = 0;
  const reader = req.body?.getReader();
  for (let next = await reader?.read(); next && !next.done; next = await reader!.read()) {
    size += next.value.length;
    if (size > PART_BYTES) {
      await reader!.cancel();
      return null;
    }
    parts.push(next.value);
  }
  return new Uint8Array(Buffer.concat(parts));
}

const fileName = (v: string | null) => {
  try {
    return decodeURIComponent(v ?? "");
  } catch {
    return "";
  }
};

/**
 * Takes a PDF in parts of at most 3 MB: Vercel refuses a request over 4.5 MB. Headers and not the address carry the
 * file's name, because addresses are kept in request logs.
 */
export async function POST(req: NextRequest) {
  if (!fromHere(req)) return say("Files can only be added from the app itself.", 403);
  const session = await auth();
  if (!session?.user?.id) return say("Sign in again to add files.", 401);
  const { db, user } = await requireUser(OUTREACH_SIGN_IN);
  if (req.headers.get("x-workspace-id") !== user.id) return say("Another client was opened in a different tab, so this file was not added. Reload this page and add it again.", 409);
  const id = req.headers.get("x-document-id") ?? "";
  try {
    const bytes = await readPart(req);
    if (!bytes) throw new UploadError("That part of the file is too large. Reload the page and add the file again.", 413);
    const { received, finished } = await addPdfPart(db, user.id, {
      id,
      name: fileName(req.headers.get("x-file-name")),
      size: Number(req.headers.get("x-file-size") ?? NaN),
      offset: Number(req.headers.get("x-part-offset") ?? NaN),
      bytes,
    });
    if (finished) await enqueue("setup/document.added", { userId: user.id, documentId: id });
    return NextResponse.json({ id, received });
  } catch (e) {
    if (e instanceof UploadError) {
      await dropUpload(db, user.id, id);
      return say(e.message, e.status);
    }
    if (e instanceof TooManyFilesError) return say(e.message, 422);
    // A fault here: the browser tries again.
    console.error("Adding a PDF failed", reasonForLog(e));
    return say("The file could not be saved. Try again in a minute.", 500);
  }
}

/** The browser gave up on an upload. */
export async function DELETE(req: NextRequest) {
  if (!fromHere(req)) return say("Files can only be removed from the app itself.", 403);
  const session = await auth();
  if (!session?.user?.id) return say("Sign in again to remove files.", 401);
  const { db, user } = await requireUser(OUTREACH_SIGN_IN);
  if (req.headers.get("x-workspace-id") === user.id) await dropUpload(db, user.id, req.headers.get("x-document-id") ?? "");
  return new NextResponse(null, { status: 204 });
}
