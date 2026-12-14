import { cookies } from "next/headers";
import { backupCopyFor, isDestination } from "@/lib/backup-copy";
import { publicMessage } from "@/lib/errors";
import { dataDir } from "@/lib/store/db";
import { sessionUser } from "@/lib/users";
import { db, SESSION_COOKIE } from "@/server/context";

/**
 * BR-06: the backup copy for the person signed in, as one ZIP file: the whole system for a System Administrator,
 * their own record for everyone else (the domain decides, never the screen). POST only, so no link or prefetch
 * can take a copy; every copy is recorded with where it was going (?to=drive, device, external or download).
 */
export async function POST(request: Request) {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const store = db();
  const user = token ? sessionUser(store, token) : null;
  if (!user) return new Response("Please sign in again.", { status: 401, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  const to = new URL(request.url).searchParams.get("to");
  if (!isDestination(to)) return new Response("Choose where the copy goes.", { status: 400, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  try {
    const copy = backupCopyFor(store, dataDir(), user, to);
    return new Response(new Uint8Array(copy.bytes), {
      headers: {
        "Content-Type": "application/zip",
        "Content-Disposition": `attachment; filename="${copy.fileName}"`,
        "X-Aegis-File-Name": encodeURIComponent(copy.fileName),
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    return new Response(publicMessage(error), { status: 409, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  }
}
