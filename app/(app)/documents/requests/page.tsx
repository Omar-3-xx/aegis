import Link from "next/link";
import { dateIn } from "@/lib/arabic";
import { listRequests, mayAsk, requestIn, REQUEST_STATES, stateOf } from "@/lib/sop-requests";
import { cairoDay } from "@/lib/time";
import { db, requireUser } from "@/server/context";
import { speakTo } from "@/server/lang";
import { InLang, PageHead, Section, Table, Tag } from "@/ui/ui";

export const metadata = { title: "Requests for an SOP" };

const TAG = { asked: "open", refused: "cancelled", agreed: "open", begun: "in_review", done: "done", dropped: "cancelled", withdrawn: "cancelled" } as const;

/** DC-44: every request a person may read: their own, and all of them for Quality. What has ended is one press away. */
export default async function Requests({ searchParams }: { searchParams: Promise<{ all?: string }> }) {
  const user = await requireUser();
  const store = db();
  const { lang, say } = await speakTo(user);
  const all = (await searchParams).all === "1";
  const rows = listRequests(store, user, all);
  return (
    <InLang lang={lang}>
      <PageHead
        eyebrow={say("Documents", "الوثائق")}
        title={
          <>
            {say("What was", "ما طُلب")} <em>{say("asked for", "من الوثائق")}</em>
          </>
        }
        lead={say("A new SOP, a change to one, or its end, on form QAS001-F01.", "إجراء جديد، أو تعديل، أو إلغاء، على نموذج QAS001-F01.")}
      >
        {mayAsk(store, user, "change") ? (
          <p className="acts" style={{ marginTop: 14 }}>
            <Link className="btn" href="/documents/ask">
              {mayAsk(store, user, "new") ? say("Ask for an SOP", "طلب SOP") : say("Ask for a change", "طلب تعديل")}
            </Link>
          </p>
        ) : null}
      </PageHead>
      <Section title={all ? say("All of them", "كل الطلبات") : say("Still open", "ما زالت مفتوحة")} count={rows.length}>
        <Table
          rows={rows}
          keyOf={(r) => r.id}
          empty={all ? say("Nothing was asked for yet.", "لم يُطلب شيء بعد.") : say("Nothing waits.", "لا شيء ينتظر.")}
          columns={[
            { label: say("Number", "الرقم"), width: "9.5rem", cell: (r) => <Link className="id" href={`/documents/requests/${r.number}`}><bdi>{r.number}</bdi></Link> },
            { label: say("What", "الطلب"), cell: (r) => requestIn(lang, r) },
            { label: say("Asked by", "صاحب الطلب"), width: "13rem", cell: (r) => <><bdi>{r.asker}</bdi><div className="small muted">{dateIn(lang, cairoDay(r.asked_at))}</div></> },
            { label: say("Where it stands", "أين وصل"), width: "14rem", cell: (r) => <Tag kind={`${TAG[stateOf(r)]} wrap`}>{REQUEST_STATES[stateOf(r)][lang]}</Tag> },
          ]}
        />
        <p className="small" style={{ marginTop: 12 }}>
          <Link href={all ? "/documents/requests" : "/documents/requests?all=1"}>{all ? say("Only the open ones", "المفتوحة فقط") : say("With those that have ended", "مع ما انتهى")}</Link>
        </p>
      </Section>
    </InLang>
  );
}
