import { notFound } from "next/navigation";
import { reportsFor } from "@/lib/reports";
import { db, requireUser } from "@/server/context";
import ReportPage from "../../../reports/[id]/page";

export const metadata = { title: "Issue Report" };

/** IM-11: a report of the Issue Manager, opened from its own menu. The same screen as in the Navigator's Reports. */
export default async function IssueReport(props: Parameters<typeof ReportPage>[0]) {
  const user = await requireUser();
  const { id } = await props.params;
  if (!reportsFor(db(), user, "Issue Manager").some((r) => r.id === id)) notFound();
  return <ReportPage {...props} />;
}
