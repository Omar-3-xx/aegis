import { notFound, redirect } from "next/navigation";
import { mayAdd, seenReport } from "@/lib/report";
import { db, requireUser } from "@/server/context";
import { speakTo } from "@/server/lang";
import { AddForm } from "@/ui/report-form";
import { InLang, PageHead } from "@/ui/ui";
import { addToReportAction } from "../../actions";

export const metadata = { title: "Add to a report" };

/** RP-03: what was sent stays as it was. What they remember later is added under it. */
export default async function AddToReport({ params }: { params: Promise<{ number: string }> }) {
  const user = await requireUser();
  const { lang, say } = await speakTo(user);
  const p = seenReport(db(), user, decodeURIComponent((await params).number));
  if (!p) notFound();
  if (!mayAdd(user, p)) redirect(`/report/${p.number}`);
  return (
    <InLang lang={lang} className="col">
      <PageHead
        eyebrow={<bdi>{p.number}</bdi>}
        title={p.by_id === user.id ? say("Add to your report", "إضافة إلى بلاغك") : say("Add to the report", "إضافة إلى البلاغ")}
        lead={say("What was sent stays as it was. This is added under it, with the time.", "ما أُرسل يبقى كما هو. الإضافة تظهر تحته بوقتها.")}
      />
      <AddForm lang={lang} number={p.number} add={addToReportAction.bind(null, p.number)} />
    </InLang>
  );
}
