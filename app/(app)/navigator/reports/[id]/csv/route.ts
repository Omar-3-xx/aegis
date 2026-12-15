import { exportReport, runReport } from "@/lib/reports";
import { departments } from "@/lib/settings";
import { currentUser, db } from "@/server/context";

/** NV-08: a report as CSV. The export is recorded. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await currentUser();
  if (!user) return new Response("Please sign in.", { status: 401 });
  const store = db();
  const { id } = await params;
  const asked = new URL(request.url).searchParams.get("dept") ?? "";
  const dept = departments(store).some((d) => d.code === asked) ? asked : "";
  if (!runReport(store, user, id, dept)) return new Response("Not found.", { status: 404 });
  const out = exportReport(store, user, id, dept);
  return new Response(out.csv, {
    headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${out.name}"`, "Cache-Control": "no-store" },
  });
}
