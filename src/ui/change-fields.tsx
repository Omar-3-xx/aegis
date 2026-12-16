import { CHANGE_TYPES, type Change } from "@/lib/change-control";
import type { QaRecord } from "@/lib/quality-record";
import type { Db } from "@/lib/store/db";
import { Pick } from "./issue-forms";
import { Long, options, RecordFields, Short, Tick } from "./quality-forms";

/** CC-01: what a request for a change says, when it is proposed and while it may still be corrected. */
export function ChangeFields({ store, now, change, start }: { store: Db; now?: QaRecord; change?: Change; start?: { title: string; details: string } }) {
  return (
    <RecordFields
      store={store}
      now={now}
      start={start}
      words={{
        details: "What is proposed", detailsHint: "What would be done from now on, precisely.", ownRef: "Their own reference", ownRefHint: "Needed when a manufacturer or supplier proposes it.",
        owner: "Change owner", ownerHint: "The head of the department that sponsors it. The owner plans it and sees it through.",
      }}
    >
      <Long name="todayIs" label="What is done today" value={change?.today_is} rows={3} required />
      <Long name="why" label="Why it is wanted" value={change?.reason} rows={3} required />
      <div className="row">
        <Pick name="type" label="Kind of change" value={change?.type ?? null} options={options(CHANGE_TYPES)} required />
        <Short name="wantedOn" type="date" label="Wanted by" hint="When there is such a day." value={change?.wanted_on} />
      </div>
      <Tick name="external" checked={!!change?.external}>A manufacturer or supplier proposes it</Tick>
    </RecordFields>
  );
}
