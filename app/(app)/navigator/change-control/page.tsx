import { CHANGE_TYPES, CLASSES, listChanges } from "@/lib/change-control";
import { mayWrite } from "@/lib/issue-manager";
import { cairoDay } from "@/lib/time";
import { db, requireUser } from "@/server/context";
import { readAsked, RecordLog, type Asked } from "@/ui/quality-list";

export const metadata = { title: "Change Log" };

/** CC-09: one log of every planned change, from which each person sees the ones they take part in. */
export default async function Changes({ searchParams }: { searchParams: Promise<Asked> }) {
  const user = await requireUser();
  const asked = readAsked(await searchParams, CLASSES);
  const rows = listChanges(db(), user, { view: asked.view, q: asked.q, class: asked.weight }, cairoDay());
  return (
    <RecordLog
      kind="change"
      title="Change Log"
      rows={rows}
      asked={asked}
      weights={CLASSES}
      weightName="Class"
      weightOf={(r) => `${r.change.class ? CLASSES[r.change.class] : "Not classified yet"}${r.change.emergency_on ? ", emergency" : ""}`}
      about={(r) => `${CHANGE_TYPES[r.change.type].split(":")[0]}, owned by ${r.owner}`}
      add={mayWrite(user) ? "Propose a change" : null}
    />
  );
}
