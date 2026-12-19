import { cookies } from "next/headers";
import { publicMessage } from "@/lib/errors";
import { issueWordCopy } from "@/lib/exports";
import { filesDir } from "@/lib/files";
import { dataDir } from "@/lib/store/db";
import { can, sessionUser } from "@/lib/users";
import { DOCX_MIME } from "@/lib/word";
import { db, SESSION_COOKIE } from "@/server/context";
import { signInFirst } from "@/server/sign-in-first";

/** DC-18: the uncontrolled Word copy of one issue, for the roles holding the export right. The export is recorded. */
export async function GET(request: Request, { params }: { params: Promise<{ issueId: string }> }) {
  const { issueId } = await params;
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const store = db();
  const user = token ? sessionUser(store, token) : null;
  if (!user) return signInFirst(request);
  if (!can(user, "exportCopies")) return new Response("Not found.", { status: 404 });
  try {
    const file = issueWordCopy(store, filesDir(dataDir()), user, Number(issueId));
    return new Response(new Uint8Array(file.bytes), {
      headers: { "Content-Type": DOCX_MIME, "Content-Disposition": `attachment; filename="${file.name}"`, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
    });
  } catch (error) {
    return new Response(publicMessage(error), { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  }
}
