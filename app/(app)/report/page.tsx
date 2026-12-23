import Link from "next/link";
import { productsKnown } from "@/lib/deviation";
import { startsFor } from "@/lib/home";
import { cairoDay } from "@/lib/time";
import { db, requireUser } from "@/server/context";
import { speakTo } from "@/server/lang";
import { ReportForm } from "@/ui/report-form";
import { InLang, PageHead } from "@/ui/ui";
import { sendReportAction } from "./actions";

export const metadata = { title: "Report it" };

/** RP-01, GEN-16: the one door for whatever went wrong. Four short questions; what kind of problem it is, Quality says. */
export default async function Report() {
  const user = await requireUser();
  const { lang, say } = await speakTo(user);
  const { report, ask } = startsFor(user);
  if (!report.length) {
    return (
      <InLang lang={lang} className="col">
        <PageHead eyebrow="Report it" title="What happened?" lead="The Inspector role reads only." />
      </InLang>
    );
  }
  return (
    <InLang lang={lang} className="col">
      <PageHead
        eyebrow={say("Report it", "إبلاغ")}
        title={
          <>
            {say("What happened?", "ماذا حدث؟")} <em>{say("In your own words.", "بكلماتك.")}</em>
          </>
        }
        lead={say("Four short questions. You do not need to know what kind of problem it is.", "أربعة أسئلة قصيرة. لا يلزم أن تعرف نوع المشكلة.")}
      />
      <ReportForm lang={lang} me={user.id} today={cairoDay()} products={productsKnown(db())} send={sendReportAction} />
      <section className="sec">
        <h2 className="sh">{say("Nothing went wrong?", "لم يحدث خطأ؟")}</h2>
        <ul className="lines">
          {ask.map((a) => (
            <li key={a.href}>
              <Link href={a.href}>{say(a.name, a.ar?.name ?? a.name)}</Link>
              <span className="t">{say(a.about, a.ar?.about ?? a.about)}</span>
            </li>
          ))}
        </ul>
      </section>
    </InLang>
  );
}
