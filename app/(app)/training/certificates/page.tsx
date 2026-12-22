import Link from "next/link";
import { dateIn } from "@/lib/arabic";
import { addDays, cairoDay } from "@/lib/time";
import { isManagerOfAnyone } from "@/lib/training";
import { CERT_WARN_DAYS, CERTIFICATE_STATE, certificateState, listCertificates } from "@/lib/training-attempts";
import { subjectName } from "@/lib/training-tests";
import { can } from "@/lib/users";
import { db, requireUser } from "@/server/context";
import { speakTo } from "@/server/lang";
import { InLang, PageHead, Section, Table, Tag } from "@/ui/ui";
import { CERTIFICATE_AR, CERTIFICATE_TAG } from "../parts";

export const metadata = { title: "Training certificates" };

export default async function Certificates({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const user = await requireUser();
  const store = db();
  const q = (await searchParams).q ?? "";
  const rows = listCertificates(store, user, q);
  const soon = addDays(cairoDay(), CERT_WARN_DAYS);
  const { lang, say } = await speakTo(user);
  const everyone = can(user, "seeOverdue");
  const team = !everyone && isManagerOfAnyone(store, user);

  return (
    <InLang lang={lang}>
      <PageHead
        eyebrow={say("Training · QAS002", "التدريب")}
        title={
          <>
            {say("Training", "شهادات")} <em>{say("certificates", "التدريب")}</em>
          </>
        }
        lead={say(
          `${everyone ? "Every certificate AEGIS has issued." : team ? "Your certificates and your team's." : "Your certificates."} One is made when a person passes a document's test and signs that they read it. It names the issue, so a new issue needs a new one.`,
          `${team ? "شهاداتك وشهادات فريقك." : "شهاداتك."} تصدر الشهادة بعد اجتياز اختبار الوثيقة والتوقيع على قراءتها. وهي لإصدار محدد، فكل إصدار جديد له شهادة جديدة.`,
        )}
      >
        <p className="acts" style={{ marginTop: 14 }}>
          <Link className="btn ghost" href="/training">
            {say("Back to training", "رجوع إلى التدريب")}
          </Link>
        </p>
      </PageHead>
      {everyone || team || rows.length > 8 || q ? (
        <form className="f" role="search">
          <div className="acts">
            <input type="search" name="q" defaultValue={q} aria-label={say("Find a certificate", "بحث عن شهادة")} placeholder={say("Name, document or number", "اسم أو وثيقة أو رقم")} style={{ flex: "1 1 14rem", width: "auto" }} />
            <button className="btn ghost" type="submit">
              {say("Find", "بحث")}
            </button>
          </div>
        </form>
      ) : null}
      <Section title={say("Certificates", "الشهادات")} count={rows.length}>
        <Table
          rows={rows}
          keyOf={(c) => c.id}
          empty={q ? say("Nothing matches.", "لا توجد نتائج.") : say("No certificate yet.", "لا توجد شهادات بعد.")}
          dim={(c) => certificateState(c) !== "valid"}
          columns={[
            { label: say("Number", "الرقم"), width: "8.5rem", cell: (c) => <Link className="id" href={`/training/certificate/${c.number}`}>{c.number}</Link> },
            ...(everyone || team ? [{ label: say("Person", "الاسم"), width: "22%", cell: (c: (typeof rows)[number]) => c.name }] : []),
            { label: say("Training", "التدريب"), cell: (c) => (<bdi>{c.code ? `${subjectName({ code: c.code, type: c.type, issue_no: c.issue_no })}: ` : ""}{c.title}</bdi>) },
            { label: say("Completed", "تاريخها"), width: "8rem", cell: (c) => dateIn(lang, c.completed_on) },
            { label: say("Valid until", "صالحة حتى"), width: "8rem", cell: (c) => (c.valid_until ? dateIn(lang, c.valid_until) : say("No end", "بلا نهاية")) },
            { label: say("Score", "الدرجة"), width: "5rem", cell: (c) => `${c.score}%` },
            // TR-22: a valid certificate within the days Home warns of says so here too.
            { label: say("Status", "الحالة"), width: "9.5rem", cell: (c) => (certificateState(c) === "valid" && c.code && c.valid_until && c.valid_until <= soon ? <Tag kind="open">{say("Expires soon", "تنتهي قريبًا")}</Tag> : <Tag kind={CERTIFICATE_TAG[certificateState(c)]}>{say(CERTIFICATE_STATE[certificateState(c)], CERTIFICATE_AR[certificateState(c)])}</Tag>) },
          ]}
        />
      </Section>
    </InLang>
  );
}
