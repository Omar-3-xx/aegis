import Link from "next/link";
import { FillFromFile } from "@/ui/fill-from-file";
import { notFound } from "next/navigation";
import { num } from "@/lib/settings";
import { cairoDay, datesIn, showDate } from "@/lib/time";
import { leavesOf } from "@/lib/late-training";
import { canSeeRecordOf, showCompleted, trainingOf } from "@/lib/training";
import { attemptsOf, certificateOf, retrainingAfter } from "@/lib/training-attempts";
import { getTest, mayReadAnswers, needFor } from "@/lib/training-tests";
import { can, userByHrId } from "@/lib/users";
import { db, requireUser } from "@/server/context";
import { ActionForm, PrintButton } from "@/ui/client";
import { Facts, PageHead, PrintHead, Section, Table, Tag } from "@/ui/ui";
import { recordListPrint } from "../../../documents/actions";
import { RetrainingForm } from "../../parts";
import { assessmentAction, completeAction, correctAction, externalAction } from "../../actions";

export const metadata = { title: "Training record" };

const KIND: Record<string, string> = {
  issue: "Document", induction: "Induction", joiner: "Joiner", mover: "New job title", refresher: "Annual refresher", external: "Outside AEGIS", correction: "Correction", plan: "Annual plan",
};

export default async function Record({ params }: { params: Promise<{ hrId: string }> }) {
  const viewer = await requireUser();
  const store = db();
  const person = userByHrId(store, decodeURIComponent((await params).hrId));
  if (!person || !canSeeRecordOf(store, viewer, person)) notFound();
  const rows = trainingOf(store, person.id);
  const quality = can(viewer, "manageTraining");
  const today = cairoDay();
  const done = rows.filter((r) => r.status === "done").length;
  /** TR-16 to TR-18: each attempt at a test, the retraining after it, and the certificate. */
  const testOf = (r: (typeof rows)[number]) => {
    const attempts = attemptsOf(store, r.id).filter((a) => a.marked_at);
    const number = certificateOf(store, r.id);
    return { attempts, number };
  };
  const testLines = (r: (typeof rows)[number]) => {
    const { attempts, number } = testOf(r);
    return (
      <>
        {attempts.map((a) => {
          const after = retrainingAfter(store, a.id);
          const open = mayReadAnswers(store, viewer, getTest(store, a.test_id)!);
          return (
            <div key={a.id} className="small">
              Test, attempt {a.no}, {showDate(cairoDay(a.marked_at!))}: {a.right_count} of {a.asked} right, {a.score}%, {a.passed ? "passed" : "not passed"}
              {open ? (
                <span className="noprint">
                  {" "}
                  · <Link href={`/training/attempt/${a.id}`}>the paper</Link>
                </span>
              ) : null}
              {after ? (
                <div className="muted">
                  Retrained by {after.trainer} on {showDate(after.given_on)}: {after.covered}
                  {after.raised_on ? ` Raised to HR and the department manager on ${showDate(after.raised_on)}.` : ""}
                </div>
              ) : null}
            </div>
          );
        })}
        {number ? (
          <div className="small">
            Certificate <Link className="id" href={`/training/certificate/${number}`}>{number}</Link>
          </div>
        ) : null}
      </>
    );
  };
  const print = recordListPrint.bind(null, `training record of ${person.name}`);

  return (
    <>
      <PrintHead title={`Training record · ${person.name}`} by={viewer.name} />
      <PageHead
        eyebrow="Individual training record · QAS002"
        title={person.name}
        lead={`${done} completed, ${rows.filter((r) => r.status === "open").length} open. Every confirmation shows the document, its issue and the time it was signed.`}
      >
        <p className="acts noprint" style={{ marginTop: 14 }}>
          <PrintButton record={print} label="Print the record" />
          {can(viewer, "exportCopies") ? (
            <a className="btn ghost" href={`/word/list/training-record?hr=${encodeURIComponent(person.hr_id)}`}>
              Word copy
            </a>
          ) : null}
          <Link className="btn ghost" href="/training">
            Back to training
          </Link>
        </p>
      </PageHead>
      <Facts
        items={[
          ["Job title", person.job_title],
          ["Department", person.department],
          ["Joined", showDate(person.joined_on)],
          ["Account", <Tag key="s" kind={person.status}>{person.status === "active" ? "Active" : "Disabled"}</Tag>],
        ]}
      />

      <Section title="Training" count={rows.length}>
        <Table
          rows={rows}
          keyOf={(r) => r.id}
          empty="Nothing assigned yet."
          dim={(r) => r.status === "superseded"}
          columns={[
            { label: "Kind", width: "8.5rem", cell: (r) => <span className="micro">{KIND[r.kind] ?? r.kind}</span> },
            {
              label: "Training",
              cell: (r) => (
                <>
                  {r.title}
                  {r.statement ? <div className="small muted">{datesIn(r.statement)}</div> : null}
                  {r.reason ? <div className="small muted">Reason: {r.reason}</div> : null}
                  {leavesOf(store, r.id).map((l) => (
                    <div key={l.at} className="small muted">
                      On leave until {showDate(l.back_on)}: it was due on {showDate(l.was_due)}. Moved by {l.by_name} on {showDate(cairoDay(l.at))}.
                    </div>
                  ))}
                  {testLines(r)}
                  {r.score !== null && !testOf(r).attempts.length ? <div className="small">Assessment {r.score}%: {r.passed ? "passed" : "not passed"}</div> : null}
                  {r.file_sha256 ? <div className="small muted">Scan kept in AEGIS</div> : null}
                </>
              ),
            },
            {
              label: "Status",
              width: "9rem",
              cell: (r) =>
                r.status === "open" ? <Tag kind={r.due_on < today ? "overdue" : "open"}>{r.due_on < today ? "Overdue" : "Open"}</Tag> : <Tag kind={r.status}>{r.status === "done" ? "Done" : "Superseded"}</Tag>,
            },
            { label: "Due", width: "7.5rem", cell: (r) => showDate(r.due_on) },
            { label: "Completed", width: "11rem", cell: (r) => <span className="small">{showCompleted(r)}</span> },
            ...(quality
              ? [
                  {
                    label: "Quality",
                    width: "15rem",
                    cell: (r: (typeof rows)[number]) => (
                      <>
                        {r.status === "open" && r.passed === 0 && person.id !== viewer.id
                          ? attemptsOf(store, r.id)
                              .slice(-1)
                              .filter((a) => a.passed === 0 && !retrainingAfter(store, a.id))
                              .map((a) => <RetrainingForm key={a.id} attemptId={a.id} second={a.no >= 2} from={cairoDay(a.marked_at!)} today={today} />)
                          : null}
                        {r.status === "open" && r.issue_id && needFor(store, r).state === "none" ? (
                          <details className="panel noprint">
                            <summary className="small">Assessment score</summary>
                            <ActionForm action={assessmentAction.bind(null, r.id)} className="f">
                              <input type="number" name="score" min={0} max={100} required aria-label="Score" />
                              <small className="muted">Pass mark {num(store, "P-07")}%</small>
                              <button className="btn small" type="submit">Record</button>
                            </ActionForm>
                          </details>
                        ) : null}
                        {r.status === "open" && !r.issue_id ? (
                          <details className="panel noprint">
                            <summary className="small">Record as held</summary>
                            <ActionForm action={completeAction.bind(null, r.id)} className="f">
                              <input type="date" name="heldOn" max={today} required aria-label="Held on" />
                              <input name="note" placeholder="Note" aria-label="Note" />
                              <input type="file" name="scan" accept="application/pdf,image/png,image/jpeg" aria-label="Attendance sheet scan" />
                              <FillFromFile input="scan" />
                              <button className="btn small" type="submit">Record</button>
                            </ActionForm>
                          </details>
                        ) : null}
                        {r.status === "done" && r.kind !== "correction" ? (
                          <details className="panel noprint">
                            <summary className="small">Correct this entry</summary>
                            <ActionForm action={correctAction.bind(null, r.id)} className="f">
                              <textarea name="correction" placeholder="The correction" required aria-label="Correction" />
                              <input name="reason" placeholder="Reason" required aria-label="Reason" />
                              <button className="btn small" type="submit">Add correction</button>
                            </ActionForm>
                          </details>
                        ) : null}
                      </>
                    ),
                  },
                ]
              : []),
          ]}
        />
      </Section>

      {quality ? (
        <Section title="Training held outside AEGIS">
          <details className="panel">
            <summary>Add classroom, external or pharmacovigilance training</summary>
            <ActionForm action={externalAction.bind(null, person.id)}>
              <label className="fld">
                <span>What it was</span>
                <input name="title" required />
              </label>
              <div className="row">
                <label className="fld">
                  <span>Held on</span>
                  <input type="date" name="heldOn" max={today} required />
                </label>
                <label className="fld">
                  <span>Scan of the sheet or certificate</span>
                  <input type="file" name="scan" accept="application/pdf,image/png,image/jpeg" />
                </label>
              </div>
              <FillFromFile input="scan" />
              <button className="btn" type="submit">
                Add to the record
              </button>
            </ActionForm>
          </details>
        </Section>
      ) : null}
    </>
  );
}
