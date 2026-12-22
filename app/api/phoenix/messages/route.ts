import { forPhoenix } from "@/lib/messages";
import { db } from "@/server/context";
import { isPhoenix } from "@/server/phoenix";

export const dynamic = "force-dynamic";

/**
 * MS-01: what Phoenix reads every few minutes, with its own token: whom AEGIS is open to there, the messages of the last two
 * days that nobody has opened, and whom to tell when AEGIS does not answer. A message says how many and by when; no record,
 * document or patient is in it. AEGIS never writes to Phoenix (SL-01).
 */
export function GET(request: Request) {
  const headers = { "Cache-Control": "no-store" };
  if (!isPhoenix(request.headers.get("authorization"))) return Response.json({ error: "Not allowed." }, { status: 401, headers });
  return Response.json(forPhoenix(db()), { headers });
}
