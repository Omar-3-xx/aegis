import { forHumanResources } from "@/lib/for-phoenix";
import { db } from "@/server/context";
import { isPhoenix } from "@/server/phoenix";

export const dynamic = "force-dynamic";

/**
 * SL-08, SL-09: what Phoenix shows Human Resources, read with the same token as the messages (MS-01) and only when somebody
 * opens one of its two screens: what each leaver still has, and the days of audits and training. It changes nothing here.
 */
export function GET(request: Request) {
  const headers = { "Cache-Control": "no-store" };
  if (!isPhoenix(request.headers.get("authorization"))) return Response.json({ error: "Not allowed." }, { status: 401, headers });
  return Response.json(forHumanResources(db()), { headers });
}
