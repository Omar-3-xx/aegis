import Link from "next/link";
import { isQuality } from "@/lib/quality-record";
import { CLASSES, lastMock, listRecalls, TYPES } from "@/lib/recall";
import { cairoDay, showDate } from "@/lib/time";
import { db, requireUser } from "@/server/context";
import { RECALLS } from "@/server/modules";
import { readAsked, RecordLog, type Asked } from "@/ui/quality-list";

export const metadata = { title: "Recall Log" };

/** RC-10: one log of every recall, alert and exercise, from which each person sees the ones they take part in. */
export default async function Recalls({ searchParams }: { searchParams: Promise<Asked> }) {
  const user = await requireUser();
  const store = db();
  const asked = readAsked(await searchParams, CLASSES);
  const rows = listRecalls(store, user, { view: asked.view, q: asked.q, class: asked.weight });
  const mock = isQuality(user) ? lastMock(store) : null;
  return (
    <RecordLog
      kind="recall"
      title="Recall Log"
      rows={rows}
      asked={asked}
      weights={CLASSES}
      weightName="Class"
      weightOf={(r) => (r.decision?.class ? CLASSES[r.decision.class] : r.recall.type === "voluntary" && !r.decision ? "Not classed yet" : "No class")}
      about={(r) => `${TYPES[r.recall.type]}: ${r.recall.product}. Coordinated by ${r.owner}`}
      add={isQuality(user) ? "New recall" : null}
    >
      {isQuality(user) ? (
        <p>
          {mock ? <>The last mock recall was <Link href={`${RECALLS}/${mock.number}`}>{mock.number}</Link>, on {showDate(mock.on)}. The next is due by {mock.due < cairoDay() ? <b style={{ color: "var(--sig)" }}>{showDate(mock.due)}</b> : showDate(mock.due)}.</> : <>No mock recall is recorded yet. <Link href={`${RECALLS}/new?type=mock`}>Start one</Link></>}
        </p>
      ) : null}
    </RecordLog>
  );
}
