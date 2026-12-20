import Link from "next/link";
import type { ReactNode } from "react";
import { notFound } from "next/navigation";
import {
  areasOf, canAdd, canChange, canShare, documentsOf, isFavouriteIssue, issueName, journalOfIssue, missingToClear, peopleOf, seenIssue, valuesOf, type Attached,
} from "@/lib/issue-manager";
import { isLate } from "@/lib/issue-reports";
import { isQuality, KIND, recordHref, recordsOfIssue } from "@/lib/quality-record";
import { actionTypes, CLEARS, companies, contacts, fieldsOf, issueType, listItems, ownLogOf, paths, PRIORITIES, stepsOf, workers, type IssueType } from "@/lib/issue-setup";
import { ACTION_LABELS, actionsOf, canRaise, canRedirect, currentRound, stepsBack, whyNotClose, type Action } from "@/lib/issue-workflow";
import { visibleDocuments } from "@/lib/navigator";
import { departments } from "@/lib/settings";
import { cairoDay, showDate, showTime } from "@/lib/time";
import { CAN, can, listUsers, ROLE_LABELS } from "@/lib/users";
import { countOf } from "@/lib/words";
import { catchUpAction } from "@/server/claude-advice";
import { draftIssueConclusionAction } from "@/server/claude-draft";
import { currentUser, db, requireUser } from "@/server/context";
import { ClaudeCheck } from "@/ui/claude-advice";
import { ClaudeDraft } from "@/ui/claude-draft";
import { Road, Section, type Step } from "@/ui/bar";
import { ActionForm } from "@/ui/client";
import { AttachFields, IssueFields, keep, Pick, Reason } from "@/ui/issue-forms";
import { JournalList } from "@/ui/journal";
import { Day, StateTag } from "@/ui/quality-forms";
import { RefreshButton } from "@/ui/refresh";
import { Facts, Table, Tag } from "@/ui/ui";
import {
  addActionAction, areasAction, attachAction, cancelAction, clearAction, completeActionAction, editAction, entryAction, favouriteIssueAction, privacyAction, redirectActionAction, reopenAction, returnActionAction, startAction,
  withdrawActionAction,
} from "../actions";

/** Its number names the tab, for the people who see it; for anyone else it stays "Issue", as the screen says not found. */
export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const user = await currentUser();
  const issue = user ? seenIssue(db(), user, Number((await params).id) || 0) : null;
  return { title: issue ? issueName(issue) : "Issue" };
}

const TABS = [
  { id: "details", label: "Issue Details" },
  { id: "journal", label: "Journal" },
  { id: "documents", label: "Documents" },
  { id: "workflow", label: "Workflow" },
  { id: "areas", label: "Departments" },
  { id: "privacy", label: "Privacy" },
] as const;

const TAG = { open: "open", cleared: "done", cancelled: "cancelled" } as const;
const ACTION_TAG = { waiting: "approved", issued: "open", done: "done", returned: "open", withdrawn: "cancelled" } as const;
const pre = { whiteSpace: "pre-line" } as const;
const plain = (iso: string) => showTime(iso).replace(/ Cairo time$/, "");

/** IM-03 to IM-08: one issue, with the tabs of its record. Each form is shown only to the people it works for; the domain checks again. */
export default async function IssuePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ tab?: string; edit?: string; add?: string }> }) {
  const user = await requireUser();
  const store = db();
  const no = Number((await params).id);
  const found = Number.isInteger(no) && no > 0 ? seenIssue(store, user, no) : null;
  if (!found) notFound();
  const i = found;
  const asked = await searchParams;
  const tab = TABS.find((t) => t.id === asked.tab)?.id ?? "details";
  const here = `/navigator/issues/${i.id}`;
  const today = cairoDay();
  const mayChange = canChange(user, i);
  const mayAdd = canAdd(user, i);
  const actions = actionsOf(store, i.id);
  const people = () => workers(store).map((u) => ({ value: u.id, label: `${u.name}, ${u.job_title}` }));
  const statuses = () => keep(listItems(store, "status"), i.status_id, i.status);

  return (
    <>
      <nav className="tabbar" aria-label={`Parts of ${issueName(i)}`}>
        {TABS.map((t) => (
          <Link key={t.id} href={`${here}?tab=${t.id}`} aria-current={t.id === tab ? "page" : undefined}>
            {t.label}
          </Link>
        ))}
      </nav>
      <h1 className="rec-line">
        <span className="id">{issueName(i)}</span>
        <span>{i.subject}</span>
        <Tag kind={TAG[i.state]}>{i.status}</Tag>
      </h1>
      {tab === "details" ? asked.edit === "1" && mayChange ? <Edit /> : <Details /> : null}
      {tab === "journal" ? asked.add === "1" && mayAdd ? <NewEntry /> : <Journal /> : null}
      {tab === "documents" ? <Documents /> : null}
      {tab === "workflow" ? <Workflow /> : null}
      {tab === "areas" ? <Areas /> : null}
      {tab === "privacy" ? <Privacy /> : null}
    </>
  );

  function Details() {
    const favourite = isFavouriteIssue(store, user, i.id);
    const type = issueType(store, i.type_id) as IssueType;
    const company: [string, ReactNode][] = type.company !== "no" || i.company ? [["Company", i.company], ["Contact", i.contact]] : [];
    const answers = valuesOf(store, i).map((v): [string, ReactNode] => [
      v.label,
      v.kind === "date" ? showDate(v.value) : v.value ? <span key={v.id} style={pre}>{v.value}</span> : v.needed === "clear" && !v.retired && i.state === "open" ? <span key={v.id} className="muted">Needed before it is cleared</span> : "",
    ]);
    const closed: [string, ReactNode][] = i.state === "open" ? [] : [
      [i.state === "cleared" ? "Cleared by" : "Cancelled by", `${i.closer ?? "AEGIS (automatic)"}, ${showTime(i.closed_at)}`],
      ["Conclusion", <span key="c" style={pre}>{i.conclusion}</span>],
    ];
    return (
      <>
        <Section title="Issue Details" tools={<RefreshButton />}>
          <Facts
            items={[
              ["Issue type", i.type],
              ["What happened", <span key="d" style={pre}>{i.details}</span>],
              ...company,
              ...answers,
              ["Priority", PRIORITIES[i.priority]],
              ["Severity", i.severity],
              ["Issue category", i.category],
              ["Product or asset", i.product],
              ["Raised by", `${i.raiser}, ${showTime(i.raised_at)}`],
              ["Handler", i.handler],
              ["Target date", i.state === "open" && isLate(i, today) ? <Tag key="t" kind="overdue">{showDate(i.target_on)}, late</Tag> : showDate(i.target_on)],
              ["Follow-up date", showDate(i.follow_up_on)],
              ...closed,
            ]}
          />
          <div className="acts noprint" style={{ marginTop: 14 }}>
            {mayChange ? (
              <Link className="btn" href={`${here}?tab=details&edit=1`}>
                Change this issue
              </Link>
            ) : null}
            <ActionForm className="inline" action={favouriteIssueAction.bind(null, i.id, !favourite)}>
              <button className="btn ghost" type="submit">
                {favourite ? "Remove from Favourites" : "Add to Favourites"}
              </button>
            </ActionForm>
            <Link className="btn ghost" href={`${here}/summary`}>
              Print Summary
            </Link>
          </div>
        </Section>
        <Followed />
        {i.state === "open" ? <Closing /> : <Reopening />}
      </>
    );
  }

  /** CA-01, CC-01, CP-01, RC-01, AU-04: the CAPAs, changes, complaints, recalls and audits that came from this issue, and the way to start one. */
  function Followed() {
    const records = recordsOfIssue(store, user, i.id);
    const may = canRaise(user);
    // An issue raised under an older type named for a complaint is not offered a complaint of its own again (the ease-of-use audit).
    const already = ownLogOf(i.type)?.kind;
    if (!records.length && !may) return null;
    return (
      <Section title="CAPA, Changes, Complaints, Recalls and Audits" count={records.length || undefined}>
        {records.length ? (
          <Table
            rows={records}
            keyOf={(r) => r.id}
            empty=""
            columns={[
              { label: "No.", width: "9rem", cell: (r) => <Link className="id" href={recordHref(r)}>{r.number}</Link> },
              { label: "Title", cell: (r) => <><b>{r.title}</b><div className="small muted">{KIND[r.kind].one}, {r.kind === "recall" ? "coordinated" : "owned"} by {r.owner}</div></> },
              { label: "Status", width: "26%", cell: (r) => <StateTag r={r} /> },
            ]}
          />
        ) : null}
        {may ? (
          <div className="acts noprint" style={{ marginTop: records.length ? 14 : 0 }}>
            {isQuality(user) && already !== "capa" ? (
              <Link className="btn ghost" href={`${KIND.capa.path}/new?issue=${i.id}`}>
                Open a CAPA from it
              </Link>
            ) : null}
            <Link className="btn ghost" href={`${KIND.change.path}/new?issue=${i.id}`}>
              Propose a change from it
            </Link>
            {isQuality(user) ? (
              <>
                {already !== "complaint" ? (
                  <Link className="btn ghost" href={`${KIND.complaint.path}/new?issue=${i.id}`}>
                    Open a complaint from it
                  </Link>
                ) : null}
                <Link className="btn ghost" href={`${KIND.recall.path}/new?issue=${i.id}`}>
                  Open a recall from it
                </Link>
                <Link className="btn ghost" href={`${KIND.audit.path}/new?type=for_cause&issue=${i.id}`}>
                  Open a for-cause audit from it
                </Link>
              </>
            ) : null}
          </div>
        ) : null}
      </Section>
    );
  }

  function Reopening() {
    if (!can(user, "manageIssues")) return null;
    return (
      <Section title="Open It Again">
        <ActionForm action={reopenAction.bind(null, i.id)} confirm={`Open ${issueName(i)} again?`}>
          <div className="checks">
            <label className="check">
              <input type="radio" name="again" value="0" defaultChecked />
              <span>Keep its target date, {showDate(i.target_on)}</span>
            </label>
            <label className="check">
              <input type="radio" name="again" value="1" />
              <span>Count its dates again from today</span>
            </label>
          </div>
          <Reason />
          <div className="acts">
            <button className="btn" type="submit">
              Open the issue again
            </button>
          </div>
        </ActionForm>
      </Section>
    );
  }

  function Closing() {
    const refused = whyNotClose(user, i);
    const left = actions.filter((a) => a.status === "waiting" || a.status === "issued");
    const missing = missingToClear(store, i);
    if (refused && !mayChange) return null;
    return (
      <Section title="Clear or Cancel">
        <p>Who closes this type: {CLEARS[i.clears]}.</p>
        {left.length ? <p>{countOf(left.length, "action is", "actions are")} still open: {left.map((a) => a.title).join(", ")}.</p> : null}
        {missing.length ? <p>Still to answer before it is cleared: {missing.join(", ")}.</p> : null}
        {refused ? (
          <p className="muted">{refused}</p>
        ) : (
          <>
            {left.length || missing.length ? null : (
              <ActionForm action={clearAction.bind(null, i.id)} confirm={`Clear ${issueName(i)}?`}>
                <label className="fld">
                  <span>Conclusion</span>
                  <textarea name="conclusion" minLength={5} maxLength={2000} rows={4} required />
                  <small>What was found, and why the issue can be closed.</small>
                </label>
                <ClaudeDraft action={draftIssueConclusionAction.bind(null, i.id)} label="Draft the conclusion with Claude" intro="Claude drafts the conclusion from the issue, its actions and its journal, with no one's name in what is sent. You read it, correct it and clear the issue." />
                <div className="acts">
                  <button className="btn" type="submit">
                    Clear the issue
                  </button>
                </div>
              </ActionForm>
            )}
            <details className="panel" style={{ marginTop: 14 }}>
              <summary>Cancel it: raised by mistake, or raised twice</summary>
              <ActionForm action={cancelAction.bind(null, i.id)} confirm={`Cancel ${issueName(i)}?`}>
                <Reason hint="The issue stays in the list as Cancelled. Its open actions are withdrawn." />
                <div className="acts">
                  <button className="btn warn" type="submit">
                    Cancel the issue
                  </button>
                </div>
              </ActionForm>
            </details>
          </>
        )}
      </Section>
    );
  }

  function Edit() {
    const handlers = people();
    return (
      <Section title="Change This Issue">
        <ActionForm action={editAction.bind(null, i.id)}>
          <IssueFields
            type={issueType(store, i.type_id) as IssueType}
            now={i}
            fields={fieldsOf(store, i.type_id)}
            values={new Map(valuesOf(store, i).map((v) => [v.id, v.value]))}
            companies={companies(store)}
            contacts={contacts(store)}
            lists={{ severity: listItems(store, "severity"), category: listItems(store, "category"), product: listItems(store, "product") }}
          >
            <div className="row">
              <Pick name="status" label="Status" value={i.status_id} empty="Raised" options={statuses()} />
              <Pick
                name="handler"
                label="Handler"
                value={i.handler_id}
                options={handlers.some((h) => h.value === i.handler_id) ? handlers : [{ value: i.handler_id, label: `${i.handler} (no active account)` }, ...handlers]}
              />
            </div>
            <div className="row">
              <label className="fld">
                <span>Follow-up date</span>
                <input type="date" name="follow" defaultValue={i.follow_up_on} required />
              </label>
              <label className="fld">
                <span>Target date</span>
                <input type="date" name="target" defaultValue={i.target_on} required />
              </label>
            </div>
            <Reason hint="It goes into the journal with your name. What was there before stays in the audit trail." />
          </IssueFields>
          <div className="acts">
            <button className="btn" type="submit">
              Save the changes
            </button>
            <Link href={here}>Leave it as it is</Link>
          </div>
        </ActionForm>
      </Section>
    );
  }

  /** The documents of the issue, each with where it opens: a file or a page in a new tab, a controlled document in the Navigator for a person who may read it there. */
  function attached(): (Attached & { opens: { href: string; label: string; away: boolean } | null })[] {
    const docs = documentsOf(store, i.id);
    const seen = docs.some((d) => d.code) ? new Set(visibleDocuments(store, user).map((d) => d.code)) : new Set<string>();
    return docs.map((d) => ({
      ...d,
      opens: d.sha256 ? { href: `/files/attached/${d.id}`, label: d.title, away: true } : d.url ? { href: d.url, label: d.title, away: true } : d.code && seen.has(d.code) ? { href: `/documents/${d.code}`, label: d.title, away: false } : null,
    }));
  }

  function Journal() {
    const docs = attached();
    return (
      <>
      <ClaudeCheck
        action={catchUpAction.bind(null, i.id)}
        label="Catch me up"
        intro="Claude reads the issue, its actions and its journal, with no one's name in what is sent, and says in a few lines where it stands and what is waiting. Read the journal for the whole story."
        none="Claude had nothing to add to what the issue says."
      />
      <JournalList
        title="Journal"
        record="issue"
        addLabel="Write a journal entry"
        addHref={mayAdd ? `${here}?tab=journal&add=1` : null}
        auditHref={can(user, "readAudit") ? `/audit?ref=${encodeURIComponent(issueName(i))}` : null}
        entries={journalOfIssue(store, i.id).map((e) => ({
          no: e.no, comment: e.comment, by: e.by_name, passedTo: e.passed_to ?? "No Change", at: plain(e.at), status: e.status, detail: e.detail, reason: null,
          docs: docs.filter((d) => d.journal_id === e.id).flatMap((d) => (d.opens ? [d.opens] : [])),
        }))}
      />
      </>
    );
  }

  function NewEntry() {
    return (
      <Section title="New Journal Entry">
        <ActionForm action={entryAction.bind(null, i.id)}>
          <label className="fld">
            <span>Comment</span>
            <input name="comment" minLength={2} maxLength={200} required />
          </label>
          <label className="fld">
            <span>Details</span>
            <textarea name="detail" maxLength={5000} rows={5} />
            <small>An entry is never changed or deleted. To correct one, write a new one.</small>
          </label>
          {mayChange ? (
            <div className="row">
              <Pick name="passTo" label="Pass to" value={null} empty="No Change" options={people().filter((p) => p.value !== i.handler_id)} hint="That person becomes the handler." />
              <Pick name="status" label="Status" value={i.status_id} empty="Raised" options={statuses()} />
            </div>
          ) : null}
          <AttachFields folded="Attach a file, a link or a document" />
          <div className="acts">
            <button className="btn" type="submit">
              Write the entry
            </button>
            <Link href={`${here}?tab=journal`}>Back to the journal</Link>
          </div>
        </ActionForm>
      </Section>
    );
  }

  function Documents() {
    const docs = attached();
    return (
      <>
        <Section title="Documents" count={docs.length} tools={<RefreshButton />}>
          <Table
            rows={docs}
            keyOf={(d) => d.id}
            empty="Nothing is attached to this issue."
            columns={[
              {
                label: "Title",
                cell: (d) => (!d.opens ? d.title : d.opens.away ? <a href={d.opens.href} target="_blank" rel="noopener noreferrer">{d.title}</a> : <Link href={d.opens.href}>{d.title}</Link>),
              },
              { label: "Kind", width: "24%", cell: (d) => (d.code ? `Controlled document ${d.code}` : d.url ? `Link to ${new URL(d.url).hostname}` : d.file_name) },
              { label: "Attached by", width: "18%", cell: (d) => d.added_by },
              { label: "On", width: "18%", cell: (d) => plain(d.added_at) },
            ]}
          />
        </Section>
        {mayAdd ? (
          <Section title="Attach">
            <ActionForm action={attachAction.bind(null, i.id)}>
              <AttachFields />
              <div className="acts">
                <button className="btn" type="submit">
                  Attach it
                </button>
              </div>
            </ActionForm>
          </Section>
        ) : null}
      </>
    );
  }

  function Workflow() {
    const now = currentRound(actions).filter((a) => a.status !== "withdrawn");
    const road: Step[] = [...new Set(now.map((a) => a.seq))].map((seq) => {
      const of = now.filter((a) => a.seq === seq);
      const due = of.filter((a) => a.status === "issued").map((a) => a.due_on ?? "").sort()[0];
      const done = of.every((a) => a.status === "done");
      const last = of.map((a) => a.ended_at ?? "").sort().at(-1);
      const who = [...new Set(of.map((a) => a.owner))].join(", ");
      return {
        label: [...new Set(of.map((a) => a.title))].join(", "),
        state: due ? "now" : done ? "done" : "next",
        line: due ? `${who}, due ${showDate(due)}` : done && last ? `${who}, ${showDate(cairoDay(last))}` : who,
      };
    });
    const mine = i.state === "open" ? actions.filter((a) => a.status === "issued" && a.owner_id === user.id) : [];
    const ready = paths(store).map((p) => ({ ...p, steps: stepsOf(store, p.id) })).filter((p) => p.steps.length);
    return (
      <>
        <Section title={i.started_at && i.path ? `Workflow: ${i.path}` : "Workflow"} count={actions.length ? `${now.filter((a) => a.status === "done").length} of ${now.length} done` : undefined} tools={<RefreshButton />}>
          {road.length > 1 && road.length <= 6 ? <Road steps={road} /> : null}
          <Table
            rows={actions}
            keyOf={(a) => a.id}
            empty="No action was given yet."
            dim={(a) => a.status === "withdrawn"}
            columns={[
              { label: "Step", width: "4rem", cell: (a) => <span id={`a${a.id}`}>{a.seq}</span> },
              {
                label: "Action",
                cell: (a) => (
                  <>
                    <b>{a.title}</b>
                    <div className="small" style={pre}>{a.result ?? a.instructions}</div>
                    {a.status === "issued" || a.status === "waiting" ? <Change a={a} /> : null}
                  </>
                ),
              },
              { label: "Given to", width: "17%", cell: (a) => (a.owner_active ? a.owner : `${a.owner} (no active account)`) },
              { label: "Status", width: "7.5rem", cell: (a) => <Tag kind={ACTION_TAG[a.status]}>{ACTION_LABELS[a.status]}</Tag> },
              {
                label: "Due",
                width: "7.5rem",
                cell: (a) => (a.due_on ? <Day on={a.due_on} late={a.status === "issued" && a.due_on < today} /> : countOf(a.days, "working day")),
              },
              { label: "Ended", width: "7.5rem", cell: (a) => (a.ended_at ? showDate(cairoDay(a.ended_at)) : "") },
            ]}
          />
        </Section>
        {mine.map((a) => (
          <Mine key={a.id} a={a} />
        ))}
        {mayChange && !i.started_at && ready.length ? (
          <Section title="Start a Workflow">
            <ActionForm action={startAction.bind(null, i.id)}>
              <Pick name="path" label="Workflow" value={i.path_id ?? null} options={ready.map((p) => ({ value: p.id, label: `${p.title}: ${p.steps.map((s) => s.title).join(", ")}` }))} required />
              <div className="acts">
                <button className="btn" type="submit">
                  Start it
                </button>
              </div>
            </ActionForm>
          </Section>
        ) : null}
        {mayChange ? (
          <details className="panel" style={{ marginTop: 18 }}>
            <summary>Add an action</summary>
            <ActionForm action={addActionAction.bind(null, i.id)}>
              <div className="row">
                <Pick name="actionType" label="Action type" value={null} options={actionTypes(store).map((t) => ({ value: t.id, label: t.title }))} required />
                <Pick name="owner" label="Given to" value={null} options={people()} required />
              </div>
              <label className="fld" style={{ maxWidth: 260 }}>
                <span>Step</span>
                <input type="number" name="seq" min={1} max={99} />
                <small>Left empty, it comes last. With the number of the step that is out now, it is given at once.</small>
              </label>
              <Reason />
              <div className="acts">
                <button className="btn" type="submit">
                  Add the action
                </button>
              </div>
            </ActionForm>
          </details>
        ) : null}
      </>
    );
  }

  /** The form of an action that waits for the person reading. */
  function Mine({ a }: { a: Action }) {
    const back = a.may_return ? stepsBack(actions, a) : [];
    return (
      <Section title={`For You: ${a.title}`} count={`Due ${showDate(a.due_on)}`}>
        <p style={pre}>{a.instructions}</p>
        <ActionForm action={completeActionAction.bind(null, a.id)}>
          <label className="fld">
            <span>What was done</span>
            <textarea name="result" minLength={5} maxLength={5000} rows={5} required />
            <small>It goes into the journal with your name and cannot be changed afterwards.</small>
          </label>
          <AttachFields folded="Attach the evidence" />
          <div className="acts">
            <button className="btn" type="submit">
              Complete it
            </button>
          </div>
        </ActionForm>
        {back.length ? (
          <details className="panel" style={{ marginTop: 14 }}>
            <summary>Send it back to an earlier step</summary>
            <ActionForm action={returnActionAction.bind(null, a.id)}>
              <Pick name="to" label="Back to" value={null} options={back.map((s) => ({ value: s.seq, label: `${s.seq}. ${s.title}` }))} required />
              <Reason hint="That step, and every one after it, is done again. What was written the first time stays." />
              <div className="acts">
                <button className="btn warn" type="submit">
                  Send it back
                </button>
              </div>
            </ActionForm>
          </details>
        ) : null}
      </Section>
    );
  }

  /** Giving an action to someone else, or withdrawing it. */
  function Change({ a }: { a: Action }) {
    const redirects = canRedirect(user, a, i);
    if (!redirects && !mayChange) return null;
    return (
      <details className="panel">
        <summary>Change</summary>
        {redirects ? (
          <ActionForm action={redirectActionAction.bind(null, a.id)}>
            <Pick name="owner" label="Give it to" value={null} options={people().filter((p) => p.value !== a.owner_id)} required />
            <Reason hint={a.due_on ? `It stays due on ${showDate(a.due_on)}.` : undefined} />
            <div className="acts">
              <button className="btn small" type="submit">
                Give it to this person
              </button>
            </div>
          </ActionForm>
        ) : null}
        {mayChange ? (
          <details className="panel">
            <summary>Withdraw it</summary>
            <ActionForm action={withdrawActionAction.bind(null, a.id)}>
              <Reason />
              <div className="acts">
                <button className="btn warn small" type="submit">
                  Withdraw this action
                </button>
              </div>
            </ActionForm>
          </details>
        ) : null}
      </details>
    );
  }

  function Areas() {
    const linked = areasOf(store, i.id);
    return (
      <Section title="Departments that see it" count={linked.length} tools={<RefreshButton />}>
        <p>{i.private ? "This issue is private, so the people of these departments do not see it." : "Every person of these departments sees this issue."}</p>
        {canShare(user, i) ? (
          <ActionForm action={areasAction.bind(null, i.id)}>
            <div className="checks">
              {departments(store).map((d) => (
                <label className="check" key={d.code}>
                  <input type="checkbox" name="area" value={d.code} defaultChecked={linked.some((l) => l.code === d.code)} />
                  <span>{d.name}</span>
                </label>
              ))}
            </div>
            <Reason />
            <div className="acts">
              <button className="btn" type="submit">
                Save the departments
              </button>
            </div>
          </ActionForm>
        ) : (
          <Table rows={linked} keyOf={(l) => l.code} empty="No department is linked to this issue." columns={[{ label: "Department", cell: (l) => l.name }]} />
        )}
      </Section>
    );
  }

  function Privacy() {
    const named = peopleOf(store, i.id);
    const everyone = listUsers(store).filter((u) => u.status === "active" || named.some((n) => n.id === u.id));
    return (
      <Section title="Privacy" tools={<RefreshButton />}>
        <Facts
          items={[
            ["Always", `${i.raiser} raised it. ${i.handler} handles it. Everyone an action was given to.`],
            ["These roles", CAN.readEveryIssue.map((r) => ROLE_LABELS[r]).join(", ")],
            ["Its departments", i.private ? "No. The issue is private." : areasOf(store, i.id).map((a) => a.name).join(", ") || "None linked"],
            ["Named people", named.map((n) => n.name).join(", ") || "None"],
          ]}
        />
        {canShare(user, i) ? (
          <div style={{ marginTop: 18 }}>
            <ActionForm action={privacyAction.bind(null, i.id)}>
              <div className="checks">
                <label className="check">
                  <input type="radio" name="private" value="0" defaultChecked={!i.private} />
                  <span>Open to the people of its departments</span>
                </label>
                <label className="check">
                  <input type="radio" name="private" value="1" defaultChecked={!!i.private} />
                  <span>Private: its departments do not see it</span>
                </label>
              </div>
              <details className="panel" open={named.length > 0}>
                <summary>Name the people who see it too</summary>
                <div className="checks">
                  {everyone.map((u) => (
                    <label className="check" key={u.id}>
                      <input type="checkbox" name="person" value={u.id} defaultChecked={named.some((n) => n.id === u.id)} />
                      <span>
                        {u.name}, {u.job_title}
                      </span>
                    </label>
                  ))}
                </div>
              </details>
              <Reason />
              <div className="acts">
                <button className="btn" type="submit">
                  Save who sees it
                </button>
              </div>
            </ActionForm>
          </div>
        ) : null}
      </Section>
    );
  }
}
