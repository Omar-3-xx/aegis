import { redirect } from "next/navigation";
import { opensNow } from "@/lib/closed";

/** IM-11: a report of the Issue Manager opens in the Reports, where it always was as well. */
export default async function Closed({ params }: { params: Promise<{ id: string }> }): Promise<never> {
  redirect(opensNow("/navigator/issues/reports/[id]", (await params).id));
}
