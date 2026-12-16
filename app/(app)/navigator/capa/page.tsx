import Link from "next/link";
import { CAPA_PRIORITIES, listCapas, SOURCES } from "@/lib/capa";
import { issueTypes } from "@/lib/issue-setup";
import { isQuality } from "@/lib/quality-record";
import { cairoDay } from "@/lib/time";
import { db, requireUser } from "@/server/context";
import { readAsked, RecordLog, type Asked } from "@/ui/quality-list";

export const metadata = { title: "CAPA Log" };

/** CA-08: one log for the whole company, from which each person sees the CAPAs they take part in. */
export default async function Capas({ searchParams }: { searchParams: Promise<Asked> }) {
  const user = await requireUser();
  const store = db();
  const asked = readAsked(await searchParams, CAPA_PRIORITIES);
  const rows = listCapas(store, user, { view: asked.view, q: asked.q, priority: asked.weight }, cairoDay());
  const old = isQuality(user) ? issueTypes(store).find((t) => /^capa\b/i.test(t.name)) : undefined;
  return (
    <RecordLog
      kind="capa"
      title="CAPA Log"
      rows={rows}
      asked={asked}
      weights={CAPA_PRIORITIES}
      weightName="Priority"
      weightOf={(r) => CAPA_PRIORITIES[r.priority]}
      about={(r) => `${SOURCES[r.source]}: ${r.source_ref}. Owned by ${r.owner}`}
      add={isQuality(user) ? "New CAPA" : null}
    >
      {old ? (
        <p className="note">
          The Issue Manager still offers &quot;{old.name}&quot; as an issue type. <Link href="/navigator/issues/types">Take it out of use</Link>, so that every CAPA is in this log.
        </p>
      ) : null}
    </RecordLog>
  );
}
