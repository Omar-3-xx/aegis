import { cookies } from "next/headers";
import { publicMessage } from "@/lib/errors";
import { listWordCopy, type WordList } from "@/lib/exports";
import { isDay } from "@/lib/time";
import { can, sessionUser } from "@/lib/users";
import { DOCX_MIME } from "@/lib/word";
import { db, SESSION_COOKIE } from "@/server/context";
import { signInFirst } from "@/server/sign-in-first";

/**
 * DC-18: the uncontrolled Word copy of a list or record: master-list, access-report, training-record (?hr=) or
 * audit-trail (the same filters as the audit page). For the roles holding the export right; the export is recorded.
 */
export async function GET(request: Request, { params }: { params: Promise<{ kind: string }> }) {
  const { kind } = await params;
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const store = db();
  const user = token ? sessionUser(store, token) : null;
  if (!user) return signInFirst(request);
  if (!can(user, "exportCopies")) return new Response("Not found.", { status: 404 });
  const q = new URL(request.url).searchParams;
  const day = (v: string | null) => (v && isDay(v) ? v : undefined);
  const word = (v: string | null) => v?.trim() || undefined;
  let list: WordList;
  if (kind === "master-list" || kind === "access-report") list = { kind };
  else if (kind === "training-record") list = { kind, hrId: q.get("hr") ?? "" };
  else if (kind === "audit-trail") list = { kind, query: { person: word(q.get("person")), ref: word(q.get("ref")), action: word(q.get("action")), from: day(q.get("from")), to: day(q.get("to")) } };
  else return new Response("Not found.", { status: 404 });
  try {
    const file = listWordCopy(store, user, list);
    return new Response(new Uint8Array(file.bytes), {
      headers: { "Content-Type": DOCX_MIME, "Content-Disposition": `attachment; filename="${file.name}"`, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
    });
  } catch (error) {
    return new Response(publicMessage(error), { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  }
}
