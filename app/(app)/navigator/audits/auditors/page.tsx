import { redirect } from "next/navigation";
import { AREA_KINDS, areas, auditors, lastAuditOf, openFindingsOf, processesLeft, type Area, type Auditor } from "@/lib/audit-plan";
import { readsProgramme } from "@/lib/audit-record";
import { isQuality } from "@/lib/quality-record";
import { departments } from "@/lib/settings";
import { cairoDay, showDate } from "@/lib/time";
import { countOf } from "@/lib/words";
import { db, requireUser } from "@/server/context";
import { AUDITS } from "@/server/modules";
import { Records } from "@/ui/audit-parts";
import { Section } from "@/ui/bar";
import { ActionForm } from "@/ui/client";
import { Pick, Reason } from "@/ui/issue-forms";
import { Lines, Long, options, people, Send, Short, Tick } from "@/ui/quality-forms";
import { RefreshButton } from "@/ui/refresh";
import { Table } from "@/ui/ui";
import { areaAction, auditorAction, processesAction, removeAuditorAction, retireAreaAction, trainingAction } from "../actions";

export const metadata = { title: "Auditors and areas" };

const TRAINED = "How they were trained, and when";
const TRAINED_HINT = "In QAS011 and in auditing. An auditor of pharmacovigilance knows its rules as well.";

/** AU-01, AU-02: who may audit, and what is audited. Quality writes both lists; whoever reads the programme reads them. */
export default async function AuditorsAndAreas() {
  const user = await requireUser();
  if (!readsProgramme(user)) redirect(AUDITS);
  const store = db();
  const writes = isQuality(user);
  const who = auditors(store, true);
  const what = areas(store, true);
  const left = processesLeft(store).length;
  const codes = departments(store).map((d) => ({ value: d.code, label: d.name }));
  const inList = new Set(who.filter((a) => !a.removed_at).map((a) => a.user_id));

  return (
    <>
      <Section title="Approved Auditors" count={who.filter((a) => !a.removed_at).length} tools={<RefreshButton />}>
        <p>Each one is trained in auditing, and audits only work they have no part in. Quality&apos;s own work is audited by somebody who does not work for Quality, or by an auditor from outside.</p>
        <Table
          rows={who}
          keyOf={(a) => a.id}
          empty="Nobody is approved to audit yet."
          dim={(a) => !!a.removed_at}
          columns={[
            {
              label: "Auditor",
              width: "36%",
              cell: (a) => (
                <>
                  <b>{a.name}</b>{a.active ? "" : " (no active account)"}
                  <div className="small muted">{a.firm || "Sato Pharma"}</div>
                  {a.removed_at ? <div className="small">No longer audits: {a.removed_reason}</div> : writes ? <ChangeAuditor a={a} /> : null}
                </>
              ),
            },
            { label: "Training", cell: (a) => <Lines>{a.training}</Lines> },
            { label: "Approved", width: "18%", cell: (a) => showDate(cairoDay(a.added_at)) },
          ]}
        />
        {writes ? (
          <div className="noprint" style={{ marginTop: 14 }}>
            <details className="panel" open={!who.length}>
              <summary>Approve one of ours</summary>
              <ActionForm action={auditorAction.bind(null, false)}>
                <Pick name="person" label="Person" value={null} options={people(store).filter((p) => !inList.has(Number(p.value)))} required />
                <Long name="training" label={TRAINED} hint={TRAINED_HINT} rows={2} max={1000} required />
                <Send>Approve this auditor</Send>
              </ActionForm>
            </details>
            <details className="panel">
              <summary>Approve somebody from outside</summary>
              <ActionForm action={auditorAction.bind(null, true)}>
                <div className="row">
                  <Short name="name" label="Their name" max={100} required />
                  <Short name="firm" label="The firm they work for" required />
                </div>
                <Long name="training" label={TRAINED} hint={TRAINED_HINT} rows={2} max={1000} required />
                <Send>Approve this auditor</Send>
              </ActionForm>
            </details>
          </div>
        ) : null}
      </Section>
      <Section title="What Is Audited" count={what.filter((x) => !x.retired_at).length}>
        <p>Every process of the quality system, and every third party that makes, stores or distributes for Sato. The yearly plan gives each one its risk.</p>
        <Table
          rows={what}
          keyOf={(x) => x.id}
          empty="Nothing is in the list yet."
          dim={(x) => !!x.retired_at}
          columns={[
            {
              label: "Area",
              cell: (x) => (
                <>
                  <b>{x.name}</b>
                  <div className="small muted">{[x.kind === "third" ? "A third party" : x.department_name ? `Work of ${x.department_name}` : "No department named", x.pv ? "part of pharmacovigilance" : ""].filter(Boolean).join(", ")}</div>
                  {x.retired_at ? <div className="small">No longer audited: {x.retired_reason}</div> : writes ? <ChangeArea x={x} /> : null}
                </>
              ),
            },
            { label: "Last audit", width: "22%", cell: (x) => <Last x={x} /> },
            { label: "Findings open", width: "30%", cell: (x) => openFindingsOf(store, x.id) || "None" },
          ]}
        />
        {writes ? (
          <div className="noprint" style={{ marginTop: 14 }}>
            {left ? (
              <ActionForm action={processesAction}>
                <p>The Quality Manual lists {countOf(left, "process", "processes")} that {left === 1 ? "is" : "are"} not here yet, each with the department whose work it is.</p>
                <Send>Add {left === 1 ? "it" : "them"} to the list</Send>
              </ActionForm>
            ) : null}
            <details className="panel" style={{ marginTop: 14 }}>
              <summary>Add a third party, or another process</summary>
              <ActionForm action={areaAction.bind(null, null)}>
                <div className="row">
                  <Short name="name" label="Its name" required />
                  <Pick name="kind" label="What it is" value={null} options={options(AREA_KINDS)} required />
                  <Pick name="department" label="Whose own work it is" value={null} empty="No department" hint="Only for a process: nobody of that department audits it." options={codes} />
                </div>
                <Tick name="pv">It is part of pharmacovigilance. The QPPV is told of its audits and gets their reports.</Tick>
                <Send>Add to the list</Send>
              </ActionForm>
            </details>
          </div>
        ) : null}
      </Section>
    </>
  );

  function Last({ x }: { x: Area }) {
    const last = lastAuditOf(store, x.id);
    return last ? <>{showDate(last.on)}<div className="small"><Records store={store} user={user} kind="audit" path={AUDITS} numbers={[last.number]} /></div></> : <span className="muted">None in AEGIS</span>;
  }

  function ChangeArea({ x }: { x: Area }) {
    return (
      <details className="panel noprint">
        <summary>Change</summary>
        <div>
          <ActionForm key={JSON.stringify(x)} action={areaAction.bind(null, x.id)}>
            {x.kind === "process" ? <Pick name="department" label="Whose own work it is" value={x.department ?? ""} empty="No department" options={codes} /> : null}
            <Tick name="pv" checked={!!x.pv}>It is part of pharmacovigilance.</Tick>
            <Reason />
            <Send small>Save the change</Send>
          </ActionForm>
          <details className="panel">
            <summary>Take it off the list</summary>
            <ActionForm action={retireAreaAction.bind(null, x.id)}>
              <Reason />
              <Send small warn>It is no longer audited</Send>
            </ActionForm>
          </details>
        </div>
      </details>
    );
  }
}

function ChangeAuditor({ a }: { a: Auditor }) {
  return (
    <details className="panel noprint">
      <summary>Change</summary>
      <div>
        <ActionForm key={a.training} action={trainingAction.bind(null, a.id)}>
          <Long name="training" label={TRAINED} value={a.training} rows={3} max={1000} required />
          <Send small>Save the training</Send>
        </ActionForm>
        <details className="panel">
          <summary>Take them off the list</summary>
          <ActionForm action={removeAuditorAction.bind(null, a.id)}>
            <Reason />
            <Send small warn>They no longer audit</Send>
          </ActionForm>
        </details>
      </div>
    </details>
  );
}
