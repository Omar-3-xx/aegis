import { exportReport, runReport } from "@/lib/reports";
import { departments } from "@/lib/settings";
import { cairoDay, isDay } from "@/lib/time";
import { currentUser, db } from "@/server/context";
import { signInFirst } from "@/server/sign-in-first";

/** NV-08: a report as CSV. The export is recorded. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await currentUser();
  if (!user) return signInFirst(request);
  const store = db();
  const { id } = await params;
  const asked = new URL(request.url).searchParams.get("dept") ?? "";
  const dept = departments(store).some((d) => d.code === asked) ? asked : "";
  const day = (name: string) => [new URL(request.url).searchParams.get(name) ?? ""].filter(isDay)[0] ?? "";
  const period = { from: day("from"), to: day("to") };
  if (!runReport(store, user, id, dept, cairoDay(), period)) return new Response("Not found.", { status: 404 });
  const out = exportReport(store, user, id, dept, cairoDay(), period);
  return new Response(out.csv, {
    headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${out.name}"`, "Cache-Control": "no-store" },
  });
}
