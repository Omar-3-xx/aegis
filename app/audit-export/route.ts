import { cookies } from "next/headers";
import { auditCsv, searchAudit, recordEvent } from "@/lib/audit";
import { cairoDay, isDay, showTime } from "@/lib/time";
import { actorOf, can, sessionUser } from "@/lib/users";
import { db, SESSION_COOKIE } from "@/server/context";
import { signInFirst } from "@/server/sign-in-first";

/** AT-06: the audit trail as CSV, for the periodic review. The export itself is recorded. */
export async function GET(request: Request) {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const store = db();
  const user = token ? sessionUser(store, token) : null;
  if (!user) return signInFirst(request);
  if (!can(user, "readAudit")) return new Response("Not found.", { status: 404 });
  const q = new URL(request.url).searchParams;
  const day = (v: string | null) => (v && isDay(v) ? v : undefined);
  const rows = searchAudit(store, {
    person: q.get("person")?.trim() || undefined,
    ref: q.get("ref")?.trim() || undefined,
    action: q.get("action")?.trim() || undefined,
    from: day(q.get("from")),
    to: day(q.get("to")),
    limit: 1_000_000,
  });
  recordEvent(store, actorOf(user), { action: "Audit trail exported", entity: "audit", ref: "CSV", summary: `${user.name} exported ${rows.length} audit records as CSV.`, after: Object.fromEntries(q) });
  const csv = `﻿${auditCsv(rows, showTime)}`;
  return new Response(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="AEGIS audit trail ${cairoDay()}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
