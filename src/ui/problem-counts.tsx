import Link from "next/link";
import { openSaid, type ProblemCount, type Span } from "@/lib/capa-count";
import { recordByNumber, recordHref, seenRecord } from "@/lib/quality-record";
import type { Db } from "@/lib/store/db";
import { showDate } from "@/lib/time";
import type { User } from "@/lib/users";
import { countOf } from "@/lib/words";
import { Section } from "./bar";

/** CA-11: how often the problem of a CAPA happened, the same number of days before it was found and after its last action. AEGIS counts; a person says whether it worked. */
export function ProblemCounts({ store, user, count }: { store: Db; user: User; count: ProblemCount }) {
  // A record this reader may not open is counted, and never named to them.
  const names = (numbers: string[]) => {
    const open = numbers.map((n) => ({ n, r: recordByNumber(store, n) })).filter((x) => x.r && seenRecord(store, user, x.r.kind, x.r.id));
    const more = numbers.length - open.length;
    return (
      <>
        {open.map(({ n, r }, i) => (
          <span key={n}>
            {i ? ", " : ""}
            <Link href={recordHref(r!)}>{n}</Link>
          </span>
        ))}
        {more ? `${open.length ? ", and " : ""}${countOf(more, "record")} you do not read` : ""}
      </>
    );
  };
  const Numbers = ({ of }: { of: Span }) => (
    <div className="fig">
      <b className="ink">{of.numbers.length}</b>
      <span className="micro">{of === count.before ? "Before it was found" : "After its last action"}</span>
      <div className="small muted">
        {showDate(of.from)} to {showDate(of.to)}
      </div>
      {of.numbers.length ? (
        <div className="small">{names(of.numbers)}</div>
      ) : null}
    </div>
  );
  return (
    <Section title="How Often It Happened" count={countOf(count.days, "day") + " on each side"}>
      <div className="figs two">
        <Numbers of={count.before} />
        <Numbers of={count.after} />
      </div>
      {openSaid(count) ? (
        <p className="note">
          <b>{openSaid(count)}</b> {names([...count.before.open, ...count.after.open])}
        </p>
      ) : null}
      <p className="small" style={{ marginTop: 10 }}>
        {count.counted}. AEGIS counts them; whether it worked is yours to say.
      </p>
    </Section>
  );
}
