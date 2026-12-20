import Link from "next/link";
import { Fragment, type ReactNode } from "react";
import { AREAS, type Area } from "@/lib/change-control";
import { mayWrite } from "@/lib/issue-manager";
import { workers } from "@/lib/issue-setup";
import { visibleDocuments } from "@/lib/navigator";
import {
  ACTION_KINDS, ACTION_STATES, ceoHearsOfExtension, evidenceOf, extensionsOf, isEnded, isOpenAction, isQuality, journalOfRecord, mayDeputise, KINDS_OF, QUALITY_OWNS, recordHref, runs, stateName, weightOf, type Evidence, type Next, type QaAction, type QaRecord,
} from "@/lib/quality-record";
import { departments } from "@/lib/settings";
import type { Db } from "@/lib/store/db";
import { showDate, showTime } from "@/lib/time";
import { can, type User } from "@/lib/users";
import {
  answerTimeAction, askTimeAction, attachEvidenceAction, dropActionAction, noteAction, ownerAction, passActionAction, planActionAction, reportActionAction, verifyActionAction,
} from "../../app/(app)/navigator/quality-actions";
import { Section } from "./bar";
import { ActionForm } from "./client";
import { AttachFields, Optional, Pick, Reason, type Option } from "./issue-forms";
import { JournalList } from "./journal";
import { RefreshButton } from "./refresh";
import { Table, Tag } from "./ui";

/** What the screens of CAPA, change control, recalls, complaints and audits share. Server components: no script reaches the browser from here. */

const plain = (iso: string) => showTime(iso).replace(/ Cairo time$/, "");
/** By department, those with none last, then by name. */
const byDepartment = (a: User, b: User) => Number(!a.department) - Number(!b.department) || (a.department ?? "").localeCompare(b.department ?? "") || a.name.localeCompare(b.name);
const asOption = (u: User): Option => ({ value: u.id, label: `${u.name}, ${u.job_title}`, group: u.department ?? "No department" });
/** GEN-06: everybody who may hold a step, under their department, so that the person is found by where they work. */
export const people = (store: Db): Option[] => workers(store).sort(byDepartment).map(asOption);
/** Only the people of Quality, for a step that only Quality may hold. */
export const qualityPeople = (store: Db): Option[] => workers(store).filter(isQuality).sort(byDepartment).map(asOption);
/** RL-06: those who may be named QA delegate, never a System Administrator (mayDeputise). */
export const deputyPeople = (store: Db): Option[] => workers(store).filter(mayDeputise).sort(byDepartment).map(asOption);
export const options = (names: Record<string, string>): Option[] => Object.entries(names).map(([value, label]) => ({ value, label }));
const RECORD_TAG: Record<string, string> = { closed: "done", cancelled: "cancelled", rejected: "cancelled", withdrawn: "cancelled", no_recall: "cancelled" };
export const StateTag = ({ r }: { r: Pick<QaRecord, "state"> & { kind?: QaRecord["kind"] } }) => <Tag kind={`${RECORD_TAG[r.state] ?? "open"} wrap`}>{stateName(r)}</Tag>;

/** Words somebody wrote, with the lines as they wrote them. */
export const Lines = ({ children }: { children: ReactNode }) => <span style={{ whiteSpace: "pre-line" }}>{children}</span>;
/**
 * A day, in red and called late when it has passed: the word says it on paper, on a phone in the sun and to somebody
 * who does not tell red from black, as Home does.
 */
export const Day = ({ on, late }: { on: string | null; late: boolean }) => (late ? <span className="day late"><b>{showDate(on)}</b> <Tag kind="overdue">Late</Tag></span> : <span className="day">{showDate(on)}</span>);

export function Long({ name, label, hint, value, rows = 4, max = 4000, required }: { name: string; label: string; hint?: ReactNode; value?: string | null; rows?: number; max?: number; required?: boolean }) {
  return (
    <label className="fld">
      <span>{label}</span>
      <textarea name={name} defaultValue={value ?? ""} rows={rows} maxLength={max} required={required} />
      {hint ? <small>{hint}</small> : null}
    </label>
  );
}

export function Short({ name, label, hint, value, type = "text", max = 200, required }: { name: string; label: string; hint?: ReactNode; value?: string | null; type?: "text" | "date" | "datetime-local" | "number"; max?: number; required?: boolean }) {
  return (
    <label className="fld">
      <span>{label}</span>
      <input name={name} type={type} defaultValue={value ?? ""} maxLength={type === "text" ? max : undefined} required={required} />
      {hint ? <small>{hint}</small> : null}
    </label>
  );
}

export function Tick({ name, children, checked }: { name: string; children: ReactNode; checked?: boolean }) {
  return (
    <label className="check">
      <input type="checkbox" name={name} value="1" defaultChecked={checked} />
      <span>{children}</span>
    </label>
  );
}

/** One answer out of a few, all of them in sight. */
export function Choose({ name, label, value, options: list, required }: { name: string; label: string; value?: string; options: Option[]; required?: boolean }) {
  return (
    <div className="fld" role="radiogroup" aria-label={label}>
      <span>{label}</span>
      <div className="checks">
        {list.map((o) => (
          <label className="check" key={o.value}>
            <input type="radio" name={name} value={o.value} defaultChecked={value === o.value} required={required} />
            <span>{o.label}</span>
          </label>
        ))}
      </div>
    </div>
  );
}

export function Send({ children, warn, small, beside }: { children: ReactNode; warn?: boolean; small?: boolean; beside?: ReactNode }) {
  return (
    <div className="acts">
      <button className={`btn${warn ? " warn" : ""}${small ? " small" : ""}`} type="submit">
        {children}
      </button>
      {beside}
    </div>
  );
}

/** What has still to be there before the next step, one line each. */
export function Missing({ title, items }: { title: string; items: string[] }) {
  if (!items.length) return null;
  return (
    <div className="note">
      <b>{title}</b>
      <ul className="sq">
        {items.map((m, n) => (
          <li key={n}>{m}</li>
        ))}
      </ul>
    </div>
  );
}

/** The tabs of a record, its number, its title and where it stands, then the one thing it waits for, with the way there. */
export function RecordHead({ r, tabs, tab, next }: { r: QaRecord; tabs: readonly { id: string; label: string }[]; tab: string; next: Next | null }) {
  return (
    <>
      <nav className="tabbar" aria-label={`Parts of ${r.number}`}>
        {tabs.map((t) => (
          <Link key={t.id} href={recordHref(r, t.id)} aria-current={t.id === tab ? "page" : undefined}>
            {t.label}
          </Link>
        ))}
      </nav>
      <h1 className="rec-line">
        <span className="id">{r.number}</span>
        <span>{r.title}</span>
        <StateTag r={r} />
      </h1>
      {next ? (
        <p className="note">
          <b>{next.who}:</b> {next.tab === tab ? next.what : <Link href={recordHref(r, next.tab)}>{next.what}</Link>}
          {next.due ? (
            <>
              {next.late ? ", late since " : ", due "}
              <Day on={next.due} late={next.late} />
            </>
          ) : null}
        </p>
      ) : (
        <p className="note ink">
          <b>
            {stateName(r)} by {r.closer}, {showDate(r.closed_on)}:
          </b>{" "}
          <Lines>{r.conclusion}</Lines>
        </p>
      )}
    </>
  );
}

/** What every CAPA, every change and every recall says about itself. */
export function RecordFields({ store, now, start, words, children }: {
  store: Db; now?: QaRecord; start?: { title: string; details: string }; words: { details: string; detailsHint: string; ownRef: string; ownRefHint: string; owner: string; ownerHint: string }; children?: ReactNode;
}) {
  return (
    <>
      <Short name="title" label="Title" value={now?.title ?? start?.title} required />
      <Long name="details" label={words.details} hint={words.detailsHint} value={now?.details ?? start?.details} max={5000} required />
      {children}
      <div className="row">
        <Pick name="department" label="Department" value={now?.department ?? null} options={departments(store).map((d) => ({ value: d.code, label: d.name }))} required />
        {now ? null : <Pick name="owner" label={words.owner} hint={words.ownerHint} value={null} options={people(store)} required />}
      </div>
      <Optional open={!!now}>
        <Long name="touches" label="What it touches" hint="Products, batches, processes, places, systems and documents." value={now?.touches} rows={2} max={2000} />
        <div className="row">
          <Short name="site" label="Site" hint="Only when it is not the company as a whole." value={now?.site} />
          <Short name="ownRef" label={words.ownRef} hint={words.ownRefHint} value={now?.own_ref} />
        </div>
      </Optional>
    </>
  );
}

const mayOwnAny = (r: QaRecord) => !QUALITY_OWNS.includes(r.kind);

/** Gives the record to another owner: for a record only Quality follows, only to a person of Quality. */
export function OwnerForm({ store, user, r }: { store: Db; user: User; r: QaRecord }) {
  if (isEnded(r) || !runs(user, r)) return null;
  return (
    <details className="panel">
      <summary>Give it to another owner</summary>
      <ActionForm action={ownerAction.bind(null, r.kind, r.id)}>
        <Pick
          name="owner"
          label="New owner"
          hint={mayOwnAny(r) ? undefined : "A person of Quality: only Quality follows it."}
          value={null}
          options={(mayOwnAny(r) ? people(store) : qualityPeople(store)).filter((p) => p.value !== r.owner_id)}
          required
        />
        <Reason />
        <Send>Give it to this person</Send>
      </ActionForm>
    </details>
  );
}

// ── Its evidence ──

type Opens = { href: string; label: string; away: boolean } | null;

/** Where each piece opens: a file or a page in a new tab, a controlled document in the Navigator for a person who may read it there. */
function withLinks(store: Db, user: User, docs: Evidence[]): (Evidence & { opens: Opens })[] {
  const seen = docs.some((d) => d.code) ? new Set(visibleDocuments(store, user).map((d) => d.code)) : new Set<string>();
  return docs.map((d) => ({
    ...d,
    opens: d.sha256 ? { href: `/files/evidence/${d.id}`, label: d.title, away: true } : d.url ? { href: d.url, label: d.title, away: true } : d.code && seen.has(d.code) ? { href: `/documents/${d.code}`, label: d.title, away: false } : null,
  }));
}

function Opener({ d }: { d: { title: string; opens: Opens } }) {
  if (!d.opens) return <>{d.title}</>;
  return d.opens.away ? <a href={d.opens.href} target="_blank" rel="noopener noreferrer">{d.title}</a> : <Link href={d.opens.href}>{d.title}</Link>;
}

export function EvidencePart({ store, user, r, actions }: { store: Db; user: User; r: QaRecord; actions: QaAction[] }) {
  const docs = withLinks(store, user, evidenceOf(store, r.id));
  return (
    <>
      <Section title="Documents" count={docs.length} tools={<RefreshButton />}>
        <Table
          rows={docs}
          keyOf={(d) => d.id}
          empty="Nothing is attached yet."
          columns={[
            { label: "Title", cell: (d) => <Opener d={d} /> },
            { label: "For", width: "15%", cell: (d) => (d.action_id ? `Action C${actions.find((a) => a.id === d.action_id)?.no}` : r.number) },
            { label: "Kind", width: "22%", cell: (d) => (d.code ? `Controlled document ${d.code}` : d.url ? `Link to ${new URL(d.url).hostname}` : d.file_name) },
            { label: "Attached by", width: "16%", cell: (d) => d.added_by },
            { label: "On", width: "16%", cell: (d) => plain(d.added_at) },
          ]}
        />
      </Section>
      {mayWrite(user) && !isEnded(r) ? (
        <Section title="Attach">
          <p>{r.kind === "complaint" ? "Photographs of the pack, letters and reports. What shows a step done is attached with the step, under Steps." : r.kind === "audit" ? "The presence sheets, the checklist as it was filled in, and copies of the evidence. What shows a step done, or a finding closed, is attached with it." : r.kind === "recall" ? "The certificate of the destruction is attached with its step, under Steps." : "The evidence of an action is attached by its owner, when it is reported done, under Actions."}</p>
          <ActionForm action={attachEvidenceAction.bind(null, r.kind, r.id)}>
            <AttachFields />
            <Send>Attach it</Send>
          </ActionForm>
        </Section>
      ) : null}
    </>
  );
}

// ── Its journal ──

export function JournalPart({ store, user, r, adding }: { store: Db; user: User; r: QaRecord; adding: boolean }) {
  const mayAdd = mayWrite(user) && !isEnded(r);
  const here = recordHref(r, "journal");
  if (adding && mayAdd) {
    return (
      <Section title="New Journal Entry">
        <ActionForm action={noteAction.bind(null, r.kind, r.id)}>
          <Short name="comment" label="Comment" required />
          <Long name="detail" label="Details" max={5000} hint="An entry is never changed or deleted. To correct one, write a new one." />
          <AttachFields folded="Attach a file, a link or a document" />
          <Send beside={<Link href={here}>Back to the journal</Link>}>Write the entry</Send>
        </ActionForm>
      </Section>
    );
  }
  const docs = withLinks(store, user, evidenceOf(store, r.id));
  return (
    <JournalList
      record={r.kind === "capa" ? "CAPA" : r.kind}
      addLabel="Write a journal entry"
      addHref={mayAdd ? `${here}&add=1` : null}
      auditHref={can(user, "readAudit") ? `/audit?ref=${encodeURIComponent(r.number)}` : null}
      entries={journalOfRecord(store, r.id).map((e) => ({
        no: e.no, comment: e.comment, by: e.by_name, passedTo: "", at: plain(e.at), status: e.state, detail: e.detail, reason: null, docs: docs.filter((d) => d.journal_id === e.id).flatMap((d) => (d.opens ? [d.opens] : [])),
      }))}
    />
  );
}

// ── Its actions ──

const ACTION_TAG = { draft: "approved", open: "open", reported: "approved", verified: "done", withdrawn: "cancelled" } as const;
const KIND_HINT = {
  capa: "A correction puts right what was found. A corrective action removes its cause. A preventive action stops it somewhere else. Retraining alone is never enough.",
  change: "What has to be ready before the change is made, or what is done after it.",
  recall: "",
  complaint: "",
  audit: "",
  release: "",
  nonconformance: "",
  deviation: "",
} as const;

function ActionFields({ store, r, now, dueHint }: { store: Db; r: QaRecord; now?: QaAction; dueHint?: string }) {
  const kinds = KINDS_OF[r.kind].filter((k) => r.state !== "effect" || k !== "before");
  return (
    <>
      <Pick name="kind" label="Kind" value={now?.kind ?? null} options={kinds.map((k) => ({ value: k, label: ACTION_KINDS[k] }))} hint={KIND_HINT[r.kind]} required />
      <Long name="text" label="What is to be done" value={now?.text} rows={2} max={1000} required />
      <Short name="proof" label="The evidence that will show it done" hint="Such as the approved SOP, the training record or the photograph." value={now?.proof} max={500} required />
      <div className="row">
        <Pick name="owner" label="Who does it" hint="One person." value={now?.owner_id ?? null} options={people(store)} required />
        <Short name="due" type="date" label="Due" hint={dueHint} value={now?.due_on} required />
      </div>
      {r.kind === "change" ? (
        <Pick name="area" label="For the effect on" value={now?.area ?? null} empty="No effect in particular" options={options(AREAS)} hint="Every effect the assessment finds needs an action of its own." />
      ) : (
        <Short name="changeRef" label="Done through a change" hint="Its number, such as CC-2026-001, when the action alters how work is done. Or QAS001-F01, when it is a document only." value={now?.change_ref} max={40} />
      )}
    </>
  );
}

export function ActionsPart({ store, user, r, actions, today, dueHint }: { store: Db; user: User; r: QaRecord; actions: QaAction[]; today: string; dueHint?: string }) {
  const writing = r.state === "plan" || r.state === "assess";
  const live = !isEnded(r) && mayWrite(user);
  const approver = can(user, "approveQuality");
  const mayAdd = live && (writing ? runs(user, r) : (r.state === "doing" || r.state === "effect") && approver);
  const evidence = withLinks(store, user, evidenceOf(store, r.id));
  const weight = weightOf(store, r);
  const askers = new Map(extensionsOf(store, r.id).filter((e) => e.granted === null).map((e) => [e.action_id, e.asker]));
  const mine = live ? actions.filter((a) => a.status === "open" && a.owner_id === user.id) : [];
  const toVerify = live && isQuality(user) ? actions.filter((a) => a.status === "reported" && a.owner_id !== user.id) : [];
  const toAnswer = live && approver ? actions.filter((a) => a.asked_id && a.asked_by !== user.id) : [];
  const counted = actions.filter((a) => a.status !== "withdrawn");
  const done = counted.filter((a) => a.status === "verified").length;

  return (
    <>
      <Section title="Actions" count={counted.length ? `${done} of ${counted.length} verified` : undefined} tools={<RefreshButton />}>
        <Table
          rows={actions}
          keyOf={(a) => a.id}
          empty="No action is planned yet."
          dim={(a) => a.status === "withdrawn"}
          columns={[
            { label: "No.", width: "3.4rem", cell: (a) => `C${a.no}` },
            {
              label: "Action",
              cell: (a) => (
                <>
                  <b><Lines>{a.text}</Lines></b>
                  <div className="small">
                    {ACTION_KINDS[a.kind]}
                    {a.area ? `, for ${AREAS[a.area as Area].toLowerCase()}` : ""}
                    {a.change_ref ? `, through ${a.change_ref}` : ""}
                  </div>
                  <div className="small">Evidence: {a.evidence ? <EvidenceFor a={a} /> : a.proof}</div>
                  {a.status !== "reported" && a.note ? <div className="small">{a.note}</div> : null}
                  <Change a={a} />
                </>
              ),
            },
            { label: "Owner", width: "18%", cell: (a) => (a.owner_active ? a.owner : `${a.owner} (no active account)`) },
            {
              label: "Due",
              width: "17%",
              cell: (a) => (
                <>
                  <Day on={a.due_on} late={a.status === "open" && a.due_on < today} />
                  {a.granted ? <div className="small muted">First: {showDate(a.first_due_on)}</div> : null}
                  {a.asked_id ? <div className="small muted">Asked: {showDate(a.asked_to)}</div> : null}
                </>
              ),
            },
            {
              label: "Status",
              width: "19%",
              cell: (a) => (
                <>
                  {a.status === "open" && a.due_on < today ? <Tag kind="overdue">Overdue</Tag> : <Tag kind={`${ACTION_TAG[a.status]} wrap`}>{ACTION_STATES[a.status]}</Tag>}
                  {a.verified_on ? <div className="small muted">{a.verifier}, {showDate(a.verified_on)}</div> : a.reported_on ? <div className="small muted">{showDate(a.reported_on)}</div> : null}
                </>
              ),
            },
          ]}
        />
      </Section>
      {mine.map((a) => (
        <Section key={`m${a.id}`} title={`With You: C${a.no}`} count={<Day on={a.due_on} late={a.due_on < today} />}>
          <p><Lines>{a.text}</Lines></p>
          <Missing title="Quality sent it back" items={a.note ? [a.note] : []} />
          <ActionForm action={reportActionAction.bind(null, a.id)}>
            <Long name="report" label="What was done" rows={3} max={2000} required />
            <p>
              <b>The evidence the plan asks for:</b> {a.proof}
            </p>
            <AttachFields />
            <Send>Report it done</Send>
          </ActionForm>
          {a.asked_id ? (
            <p className="muted">More time was asked for, to {showDate(a.asked_to)}. A Quality Approver answers.</p>
          ) : a.due_on >= today ? (
            <details className="panel">
              <summary>Ask for more time</summary>
              <AskTime a={a} />
            </details>
          ) : null}
        </Section>
      ))}
      {toVerify.map((a) => (
        <Section key={`v${a.id}`} title={`To Verify: C${a.no}`} count={a.owner}>
          <p><Lines>{a.report}</Lines></p>
          <p>
            <b>The plan asks for:</b> {a.proof}. <b>Attached:</b> <EvidenceFor a={a} />
          </p>
          <ActionForm action={verifyActionAction.bind(null, a.id, true)}>
            <Short name="note" label="Note" hint="Only when there is something to say." max={500} />
            <Send>The evidence shows it done</Send>
          </ActionForm>
          <details className="panel">
            <summary>Send it back</summary>
            <ActionForm action={verifyActionAction.bind(null, a.id, false)}>
              <Short name="note" label="What is missing" max={500} required />
              <Send warn>Send it back to {a.owner}</Send>
            </ActionForm>
          </details>
        </Section>
      ))}
      {toAnswer.map((a) => (
        <Section key={`t${a.id}`} title={`More Time for C${a.no}?`} count={askers.get(a.id)}>
          <p>
            From {showDate(a.due_on)} to <b>{showDate(a.asked_to)}</b>. {a.asked_reason}
          </p>
          <ActionForm action={answerTimeAction.bind(null, a.id, true)}>
            <Short name="answer" label="Why it is granted" max={500} required />
            {ceoHearsOfExtension(weight, a) ? <Tick name="ceo">I told the Chief Executive Officer: this is another extension of a {weight} action.</Tick> : null}
            <Send>Grant it</Send>
          </ActionForm>
          <details className="panel">
            <summary>Refuse it</summary>
            <ActionForm action={answerTimeAction.bind(null, a.id, false)}>
              <Short name="answer" label="Why it is refused" max={500} required />
              <Send warn>Keep the date</Send>
            </ActionForm>
          </details>
        </Section>
      ))}
      {mayAdd ? (
        <Section title="Add an Action">
          <ActionForm action={planActionAction.bind(null, r.kind, r.id, null)}>
            <ActionFields store={store} r={r} dueHint={dueHint} />
            {writing ? null : <Reason hint="It was approved without this action, so the reason goes into the journal." />}
            <Send>Add the action</Send>
          </ActionForm>
        </Section>
      ) : null}
    </>
  );

  function EvidenceFor({ a }: { a: QaAction }) {
    return evidence.filter((d) => d.action_id === a.id).map((d, n) => (
      <span key={d.id}>
        {n ? ", " : ""}
        <Opener d={d} />
      </span>
    ));
  }

  function AskTime({ a }: { a: QaAction }) {
    return (
      <ActionForm action={askTimeAction.bind(null, a.id)}>
        <Short name="to" type="date" label="New date" required />
        <Reason hint="It is asked for before the due date passes. A Quality Approver answers." />
        <Send small>Ask for this date</Send>
      </ActionForm>
    );
  }

  /** A planned action is rewritten; an approved one is passed on, given more time, or withdrawn. */
  function Change({ a }: { a: QaAction }) {
    if (!live || !(a.status === "draft" || isOpenAction(a))) return null;
    const draft = a.status === "draft" && writing && runs(user, r);
    const pass = a.status === "open" && runs(user, r);
    const time = pass && a.owner_id !== user.id && !a.asked_id && a.due_on >= today;
    const drop = draft || (isOpenAction(a) && approver);
    if (!draft && !pass && !drop) return null;
    return (
      <details className="panel">
        <summary>Change</summary>
        <div>
          {draft ? (
            <ActionForm action={planActionAction.bind(null, r.kind, r.id, a.id)}>
              <Fragment key={JSON.stringify(a)}>
                <ActionFields store={store} r={r} now={a} dueHint={dueHint} />
              </Fragment>
              <Send small>Save the action</Send>
            </ActionForm>
          ) : null}
          {pass ? (
            <details className="panel">
              <summary>Give it to another person</summary>
              <ActionForm action={passActionAction.bind(null, a.id)}>
                <Pick name="owner" label="Who does it" value={null} options={people(store).filter((p) => p.value !== a.owner_id)} hint={`It stays due on ${showDate(a.due_on)}.`} required />
                <Reason />
                <Send small>Give it to this person</Send>
              </ActionForm>
            </details>
          ) : null}
          {time ? (
            <details className="panel">
              <summary>Ask for more time</summary>
              <AskTime a={a} />
            </details>
          ) : null}
          {drop ? (
            <details className="panel">
              <summary>Withdraw it</summary>
              <ActionForm action={dropActionAction.bind(null, a.id)}>
                <Reason />
                <Send small warn>Withdraw this action</Send>
              </ActionForm>
            </details>
          ) : null}
        </div>
      </details>
    );
  }
}
