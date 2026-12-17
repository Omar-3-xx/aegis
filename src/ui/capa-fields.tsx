import { CAPA_PRIORITIES, SOURCES, type Capa } from "@/lib/capa";
import type { QaRecord } from "@/lib/quality-record";
import type { Db } from "@/lib/store/db";
import { Pick } from "./issue-forms";
import { options, RecordFields, Short } from "./quality-forms";

/** CA-01: what a CAPA says when it is opened, and while it may still be corrected. */
export function CapaFields({ store, now, start }: { store: Db; now?: QaRecord & Capa; start?: { title: string; details: string; source: string; sourceRef: string; foundOn: string; priority?: string; priorityReason?: string } }) {
  return (
    <RecordFields
      store={store}
      now={now}
      start={start}
      words={{
        details: "What the problem is", detailsHint: "Facts only: what, where and when. Never write a patient's name.", ownRef: "Their own reference",
        ownRefHint: "The number a manufacturer, an auditor or Pharmacovigilance gave it.", owner: "Plan owner", ownerHint: "The head of the department where the problem is. The owner finds the cause and writes the plan.",
      }}
    >
      <div className="row">
        <Pick name="source" label="Where it was found" value={now?.source ?? (start?.source || null)} options={options(SOURCES)} required />
        <Short name="sourceRef" label="Its reference" hint="The number of the deviation, the complaint or the report." value={now?.source_ref ?? start?.sourceRef} required />
        <Short name="foundOn" type="date" label="Found on" hint="The plan is due 30 days after this day." value={now?.found_on ?? start?.foundOn} required />
      </div>
      <div className="row">
        <Pick name="priority" label="Priority" hint="As its source classed it. The Quality Approver confirms it." value={now?.priority ?? start?.priority ?? null} options={options(CAPA_PRIORITIES)} required />
        <Short name="priorityReason" label="Why it has that priority" value={now?.priority_reason ?? start?.priorityReason} max={1000} required />
      </div>
    </RecordFields>
  );
}
