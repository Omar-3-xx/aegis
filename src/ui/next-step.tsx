import Link from "next/link";
import { checkSopAction } from "@/server/claude-advice";
import { ClaudeCheck } from "./claude-advice";
import { FillFromFile } from "./fill-from-file";
import type { ReactNode } from "react";
import { addFormAction, approvalAction, attachAction, attachFormsAction, returnAction, reviewAction, sendForReviewAction } from "../../app/(app)/documents/actions";
import { codeWithVersion, effectiveIssue, formsOf, openIssue, opensDocument, STATUS_LABELS, type DocumentRow, type IssueRow, type ReviewRow } from "@/lib/documents";
import { draftSource, latestRound, packOf, STAGE_NO, stageOf, stillToDo, travelsWith, type PackItem } from "@/lib/pack";
import { num } from "@/lib/settings";
import { canWriteSop, isWritten, latestSopText, typeWord } from "@/lib/sop-text";
import type { Db } from "@/lib/store/db";
import { addDays, cairoDay, showDate } from "@/lib/time";
import { can, getUser, has, listUsers, type User } from "@/lib/users";
import { ActionForm } from "./client";
import { Day } from "./quality-forms";
import { Section, Table, Tag } from "./ui";

const STEPS = ["Write", "Review", "Sign", "Effective"];

/** The four steps of every issue, and the one thing it is waiting for now. Everything else is under Details and history. */
export function NextStep({ store, user, doc, issue }: { store: Db; user: User; doc: DocumentRow; issue: IssueRow }) {
  const stage = stageOf(store, issue);
  const at = STAGE_NO[stage];
  return (
    <section className="next" aria-label="The next step">
      <ol className="steps">
        {STEPS.map((s, i) => (
          <li key={s} className={i + 1 < at ? "done" : i + 1 === at ? "now" : undefined} aria-current={i + 1 === at ? "step" : undefined}>
            <span className="no">{i + 1}</span>
            {s}
          </li>
        ))}
      </ol>
      <div className="next-body">{body(store, user, doc, issue, stage)}</div>
    </section>
  );
}

const Do = ({ children }: { children: ReactNode }) => <h2 className="next-do">{children}</h2>;

function body(store: Db, user: User, doc: DocumentRow, issue: IssueRow, stage: ReturnType<typeof stageOf>): ReactNode {
  const controller = can(user, "manageDocuments");
  const mine = issue.author_id === user.id;
  const people = listUsers(store).filter((p) => p.status === "active");
  const author = getUser(store, issue.author_id)!.name;
  const kind = doc.type === "SOP" ? "SOP" : doc.type.toLowerCase();
  const parent = travelsWith(store, doc);

  if (stage === "approved") {
    return (
      <>
        <Do>Nothing to do: it becomes Effective on {showDate(issue.effective_date)}</Do>
        <p className="small muted">AEGIS makes the change by itself on that day.</p>
      </>
    );
  }

  // DC-21: a form needs only its PDF, or its text written in AEGIS (DC-25), here. Everything after that happens on its
  // SOP's page.
  if (parent && !(stage === "write" && !issue.file_sha256)) {
    const written = issue.status === "draft" && draftSource(store, issue) === "text" && canWriteSop(store, user, issue.id);
    return (
      <>
        <Do>
          {issue.status === "in_review" ? "Under review" : "Ready: it goes"} with {parent.code} {parent.title}
        </Do>
        <p className="acts">
          <Link className="btn" href={`/documents/${parent.code}`}>
            Open {parent.code}
          </Link>
          {issue.file_sha256 ? <Draft issue={issue} label={`Read the ${kind}`} /> : null}
          {written ? (
            <>
              <Link className="btn ghost" href={`/documents/${doc.code}/write`}>
                Change the text
              </Link>
              <Preview code={doc.code} />
            </>
          ) : null}
        </p>
        {issue.status === "draft" && (controller || mine) && !written ? <ReplacePdf code={doc.code} issue={issue} /> : null}
      </>
    );
  }

  if (stage === "write") {
    if (!controller && !mine) return <Do>{author} is writing it</Do>;
    const left = stillToDo(store, issue.id);
    const writable = isWritten(doc.type) && canWriteSop(store, user, issue.id);
    const started = !!latestSopText(store, issue.id);
    const what = typeWord(doc.type);
    if (!writable) {
      return (
        <>
          <Do>Attach the {kind} as a PDF</Do>
          <AttachPdf code={doc.code} issue={issue} />
        </>
      );
    }
    if (!left.text.length) {
      return (
        <>
          <Do>{left.forms.length === 1 ? "Write its form" : "Write each form"}</Do>
          <p className="small muted">Write {left.forms.length === 1 ? "the form" : "each form"} in AEGIS, as you wrote the SOP. It then goes for review with the SOP.</p>
          <ul className="form-todo">
            {left.forms.map((f) => {
              const begun = latestSopText(store, f.issue.id);
              return (
                <li key={f.doc.id}>
                  <span>
                    <b className="id">{f.doc.code}</b> {f.doc.title}
                    {begun ? <span className="small muted"> · still to write: {stillToDo(store, f.issue.id).text.join("; ")}</span> : null}
                  </span>
                  {canWriteSop(store, user, f.issue.id) ? (
                    <Link className="btn" href={`/documents/${f.doc.code}/write`}>
                      {begun ? "Continue writing" : "Write it in AEGIS"}
                    </Link>
                  ) : null}
                </li>
              );
            })}
          </ul>
          <details className="panel">
            <summary>A form is already written in Word: attach its PDF instead</summary>
            <ActionForm action={attachFormsAction.bind(null, doc.code, issue.id)}>
              {left.forms.map((f) => (
                <label className="fld form-pdf" key={f.doc.id}>
                  <span>
                    {f.doc.code} · {f.doc.title}
                  </span>
                  <input type="file" name={`form-${f.issue.id}`} accept="application/pdf" />
                </label>
              ))}
              <button className="btn" type="submit">
                Attach
              </button>
            </ActionForm>
          </details>
          <p className="acts">
            <Link className="btn ghost" href={`/documents/${doc.code}/write`}>
              Change the text
            </Link>
            <Preview code={doc.code} />
          </p>
        </>
      );
    }
    return (
      <>
        <Do>{started ? `Finish writing the ${what}` : `Write the ${what}`}</Do>
        {started ? <p className="small muted">Still to write: {left.text.join("; ")}.</p> : null}
        <p className="acts">
          <Link className="btn" href={`/documents/${doc.code}/write`}>
            {started ? "Continue writing" : "Start writing"}
          </Link>
          {started ? <Preview code={doc.code} /> : null}
        </p>
        {started ? null : (
          <details className="panel">
            <summary>It is already written: attach its PDF instead</summary>
            <AttachPdf code={doc.code} issue={issue} />
          </details>
        )}
      </>
    );
  }

  const pack = packOf(store, doc.id);
  const withForms = pack.length ? `, with ${pack.map((p) => p.doc.code).join(", ")}` : "";

  if (stage === "send") {
    if (!controller) return <Do>Written. Document Control sends it for review</Do>;
    const authors = new Set([issue.author_id, ...pack.map((p) => p.issue.author_id)]);
    const fromText = draftSource(store, issue) === "text";
    const asked = latestRound(store, issue.id).filter((r) => r.outcome === "comments");
    return (
      <>
        <Do>{asked.length ? "Make the changes, then choose who reviews it" : "Choose who reviews it"}</Do>
        <Comments said={asked} />
        {fromText ? null : <ReplacePdf code={doc.code} issue={issue} open={!!asked.length} />}
        {fromText && doc.type === "SOP" ? (
          <ClaudeCheck
            action={checkSopAction.bind(null, issue.id)}
            label="Check the SOP before it goes"
            intro="AEGIS checks its codes against the register and its abbreviations and definitions against the text; Claude reads for roles with no responsibilities, forms named by title, and job titles missing from the training matrix."
            none="Nothing to point out in the saved text."
          />
        ) : null}
        <ActionForm action={sendForReviewAction.bind(null, doc.code, issue.id)}>
          <div className="checks">
            {people
              .filter((p) => !authors.has(p.id) && has(p, "reviewer", "quality_approver", "document_controller"))
              .map((p) => (
                <label className="check" key={p.id}>
                  <input type="checkbox" name="reviewer" value={p.id} />
                  <span>
                    {p.name}
                    <br />
                    <span className="small muted">{p.job_title}</span>
                  </span>
                </label>
              ))}
          </div>
          <p className="small muted">
            They have {num(store, "P-01")} working days. AEGIS sends {doc.code}
            {withForms}.
          </p>
          <p className="acts">
            <button className="btn" type="submit">
              Send for review
            </button>
            {fromText ? (
              <>
                <Preview code={doc.code} />
                <Link className="btn ghost" href={`/documents/${doc.code}/write`}>
                  Change the text
                </Link>
              </>
            ) : (
              <Draft issue={issue} label="Read the draft" />
            )}
          </p>
        </ActionForm>
      </>
    );
  }

  const round = latestRound(store, issue.id);
  if (stage === "reviewing") {
    const own = round.find((r) => r.reviewer_id === user.id && !r.responded_at);
    const waiting = round.filter((r) => !r.responded_at);
    if (own) {
      return (
        <>
          <Do>Read it, then give your answer by {showDate(own.due_on)}</Do>
          <p className="acts">
            <Draft issue={issue} label={`Read ${doc.code}`} main />
            {pack.map((p) => (
              <Draft key={p.doc.id} issue={p.issue} label={p.doc.code} />
            ))}
          </p>
          <ActionForm action={reviewAction.bind(null, doc.code, own.id)}>
            <div className="checks">
              <label className="check">
                <input type="radio" name="outcome" value="no_comments" required />
                <span>No comments</span>
              </label>
              <label className="check">
                <input type="radio" name="outcome" value="comments" />
                <span>I have comments</span>
              </label>
            </div>
            <label className="fld">
              <span>Comments, if you have any</span>
              <textarea name="comments" />
            </label>
            <button className="btn" type="submit">
              Record my review
            </button>
          </ActionForm>
        </>
      );
    }
    const due = waiting.map((r) => r.due_on).sort()[0];
    return (
      <>
        <Do>Waiting for {waiting.map((r) => r.reviewer_name).join(", ")}</Do>
        <p className="small muted">
          Due <Day on={due} late={due < cairoDay()} />. The review is on their home screen.
        </p>
        <p className="acts">
          <Draft issue={issue} label="Read the draft" />
        </p>
      </>
    );
  }

  if (stage === "comments") {
    const said = round.filter((r) => r.outcome === "comments");
    return (
      <>
        <Do>{said.map((r) => r.reviewer_name).join(", ")} asked for changes</Do>
        <Comments said={said} />
        {controller ? (
          <>
            <ActionForm action={returnAction.bind(null, doc.code, issue.id)}>
              <input type="hidden" name="reason" value="Changes asked for in the review." />
              <button className="btn" type="submit">
                Open it for changes
              </button>
            </ActionForm>
            <details className="panel">
              <summary>No change is needed: go on to the signature</summary>
              <Sign store={store} doc={doc} issue={issue} people={people} pack={pack} />
            </details>
          </>
        ) : (
          <p className="small muted">Document Control opens it for changes.</p>
        )}
      </>
    );
  }

  if (!controller) {
    return (
      <>
        <Do>Reviewed. The paper is signed by hand next</Do>
        <p className="acts">
          <Draft issue={issue} label="Read the draft" />
        </p>
      </>
    );
  }
  return (
    <>
      <Do>Print it, sign it by hand, attach the scan</Do>
      <Sign store={store} doc={doc} issue={issue} people={people} pack={pack} />
    </>
  );
}

function Sign({ store, doc, issue, people, pack }: { store: Db; doc: DocumentRow; issue: IssueRow; people: User[]; pack: PackItem[] }) {
  const today = cairoDay();
  const authors = new Set([issue.author_id, ...pack.map((p) => p.issue.author_id)]);
  const signers = people.filter((p) => has(p, "quality_approver") && !authors.has(p.id) && !p.roles.includes("system_admin"));
  return (
    <>
      <p className="acts">
        <Draft issue={issue} label={`Print ${doc.code}`} main />
        {pack.map((p) => (
          <Draft key={p.doc.id} issue={p.issue} label={`Print ${p.doc.code}`} />
        ))}
      </p>
      <ActionForm action={approvalAction.bind(null, doc.code, issue.id)}>
        <label className="fld">
          <span>Scan of the signed paper</span>
          <input type="file" name="scan" accept="application/pdf,image/png,image/jpeg" required />
          {pack.length ? <small>One scan of {doc.code} with its forms behind it. They are approved together.</small> : null}
        </label>
        <FillFromFile input="scan" />
        <div className="row">
          <label className="fld">
            <span>Approved by</span>
            <select name="approver" required>
              {signers.length === 1 ? null : <option value="">Choose</option>}
              {signers.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <label className="fld">
            <span>Signed on</span>
            <input type="date" name="approvedOn" max={today} defaultValue={today} required />
          </label>
          <label className="fld">
            <span>In use from</span>
            <input type="date" name="effective" defaultValue={addDays(today, 7)} required />
            <small>Within {num(store, "P-02")} days of signing.</small>
          </label>
        </div>
        <button className="btn" type="submit">
          Record the approval
        </button>
      </ActionForm>
    </>
  );
}

function Draft({ issue, label, main = false }: { issue: IssueRow; label: string; main?: boolean }) {
  if (!issue.file_sha256) return null;
  return (
    <a className={main ? "btn" : "btn ghost"} href={`/files/${issue.id}/file`} target="_blank" rel="noopener">
      {label}
    </a>
  );
}

function Comments({ said }: { said: ReviewRow[] }) {
  return said.map((r) => (
    <p className="note" key={r.id} style={{ whiteSpace: "pre-line" }}>
      <b>{r.reviewer_name}:</b> {r.comments}
    </p>
  ));
}

function ReplacePdf({ code, issue, open = false }: { code: string; issue: IssueRow; open?: boolean }) {
  return (
    <details className="panel" open={open}>
      <summary>Replace the PDF</summary>
      <AttachPdf code={code} issue={issue} />
    </details>
  );
}

function Preview({ code }: { code: string }) {
  return (
    <a className="btn ghost" href={`/documents/${code}/paper`} target="_blank" rel="noopener">
      See the paper
    </a>
  );
}

function AttachPdf({ code, issue }: { code: string; issue: IssueRow }) {
  return (
    <ActionForm action={attachAction.bind(null, code, issue.id)}>
      <label className="fld">
        <span>The PDF</span>
        <input type="file" name="file" accept="application/pdf" required />
      </label>
      <button className="btn" type="submit">
        Attach
      </button>
    </ActionForm>
  );
}

/** The forms of a document: where each one stands, and one line to add another while the document is a Draft. */
export function FormsOf({ store, user, doc, open }: { store: Db; user: User; doc: DocumentRow; open: IssueRow | null }) {
  // DC-09: a form still in preparation is listed only to those who may open it.
  const forms = formsOf(store, doc.id).filter((f) => opensDocument(store, user, f.id));
  const canAdd = !!open && open.status === "draft" && can(user, "manageDocuments") && (doc.type === "SOP" || doc.type === "Policy" || doc.type === "Manual");
  if (!forms.length && !canAdd) return null;
  return (
    <Section title={`Forms of this ${doc.type === "SOP" ? "SOP" : doc.type.toLowerCase()}`} count={forms.length || undefined}>
      {forms.length ? (
        <Table
          rows={forms}
          keyOf={(f) => f.id}
          empty=""
          dim={(f) => !!f.cancelled}
          columns={[
            {
              label: "Code",
              width: "12rem",
              cell: (f) => {
                const shown = effectiveIssue(store, f.id) ?? openIssue(store, f.id);
                return (
                  <Link className="id" href={`/documents/${f.code}`}>
                    {shown ? codeWithVersion(f, shown.issue_no) : f.code}
                  </Link>
                );
              },
            },
            { label: "Title", cell: (f) => f.title },
            {
              label: "Status",
              width: "13rem",
              cell: (f) => {
                const now = openIssue(store, f.id);
                if (f.cancelled) return <Tag kind="cancelled">{STATUS_LABELS.cancelled}</Tag>;
                if (now?.status === "draft" && !now.file_sha256) {
                  // DC-25: a form written in AEGIS needs no PDF; its paper is made when its SOP is sent.
                  if (draftSource(store, now) !== "text") return <Tag kind="open">To write</Tag>;
                  return stillToDo(store, now.id).text.length ? <Tag kind="open">Being written</Tag> : <Tag kind="draft">Written</Tag>;
                }
                const status = effectiveIssue(store, f.id) ? "effective" : (now?.status ?? "draft");
                return <Tag kind={status}>{STATUS_LABELS[status]}</Tag>;
              },
            },
          ]}
        />
      ) : null}
      {canAdd ? (
        <ActionForm action={addFormAction.bind(null, doc.code, open.id)} className="f sop-add">
          <label className="fld">
            <span>Add a form by its title</span>
            <input name="formTitle" required minLength={3} />
          </label>
          <button className="btn ghost" type="submit">
            Add the form
          </button>
        </ActionForm>
      ) : null}
    </Section>
  );
}
