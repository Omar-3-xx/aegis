import Link from "next/link";
import { cairoDay, showDate } from "@/lib/time";
import { retrainedLately, waitingRetraining } from "@/lib/training-attempts";
import { INDUCTION, issuesMissingTest, issuesToTest, listTests, questionsOf, subjectName, TEST_STATUS, type Test } from "@/lib/training-tests";
import { can } from "@/lib/users";
import { countOf } from "@/lib/words";
import { db, requireAny } from "@/server/context";
import { ActionForm } from "@/ui/client";
import { PageHead, Section, Table, Tag } from "@/ui/ui";
import { RetrainingForm, TEST_TAG } from "../parts";
import { writeTestAction } from "./actions";

export const metadata = { title: "Training tests" };

export default async function Tests() {
  const user = await requireAny("manageTraining", "seeOverdue");
  const store = db();
  const edit = can(user, "manageTraining");
  const today = cairoDay();
  const all = listTests(store);
  const live = all.filter((t) => t.status !== "retired");
  const old = all.filter((t) => t.status === "retired");
  const missing = issuesMissingTest(store);
  const failed = waitingRetraining(store);
  const retrained = retrainedLately(store);
  // One version of a document's test is written at a time.
  const beingWritten = new Set(live.filter((t) => t.status !== "approved").map((t) => t.document_id ?? 0));
  const issues = issuesToTest(store).filter((i) => !beingWritten.has(i.document_id));

  const columns = [
    { label: "Test of", width: "13rem", cell: (t: Test) => <Link className="id" href={`/training/tests/${t.id}`}>{subjectName(t)}</Link> },
    { label: "Title", cell: (t: Test) => <Link href={`/training/tests/${t.id}`}>{t.title}</Link> },
    { label: "Version", width: "5.5rem", cell: (t: Test) => t.version },
    { label: "Questions", width: "8rem", cell: (t: Test) => { const n = questionsOf(store, t.id).length; return t.ask && t.ask < n ? `${t.ask} of ${n} asked` : n; } },
    { label: "Status", width: "12.5rem", cell: (t: Test) => <Tag kind={TEST_TAG[t.status]}>{TEST_STATUS[t.status]}</Tag> },
    { label: "Approved", width: "13rem", cell: (t: Test) => (t.approved_at ? <span className="small">{t.approver}, {showDate(cairoDay(t.approved_at))}</span> : <span className="small muted">Written by {t.writer}</span>) },
  ];

  return (
    <>
      <PageHead
        eyebrow="Training · QAS002-F05"
        title={
          <>
            Training <em>tests</em>
          </>
        }
        lead="A document with a test is signed only after its test is passed. Quality writes the test, a Quality Approver who wrote none of it signs it, and AEGIS asks and marks the questions."
      >
        <p className="acts" style={{ marginTop: 14 }}>
          <Link className="btn ghost" href="/training/certificates">
            Certificates
          </Link>
          <Link className="btn ghost" href="/training">
            Back to training
          </Link>
        </p>
      </PageHead>

      {retrained.length ? (
        <div className="note" role="status">
          {retrained.map((r) => (
            <p key={r.attempt_id} style={{ margin: "0 0 4px" }}>
              <b>Retraining recorded.</b> Attempt {r.next} is open for{" "}
              <Link href={`/training/record/${encodeURIComponent(r.hr_id)}`}>{r.name}</Link>, {r.title}: retrained by {r.trainer} on {showDate(r.given_on)}.
            </p>
          ))}
        </div>
      ) : null}

      {failed.length ? (
        <Section title="Not passed: retraining to record" count={failed.length} id="retraining">
          {failed.map((f) => (
            <div key={f.attempt_id} id={`a${f.attempt_id}`} className="panel-plain">
              <p>
                <Link href={`/training/record/${encodeURIComponent(f.hr_id)}`}>
                  <b>{f.name}</b>
                </Link>{" "}
                · {f.title}
                <br />
                <span className="small muted">
                  Attempt {f.no} on {showDate(cairoDay(f.marked_at))}: {f.score}%, not passed · due {showDate(f.due_on)}
                </span>
              </p>
              {!edit ? null : f.user_id === user.id ? <p className="small muted">Someone else in Quality records your own retraining.</p> : <RetrainingForm attemptId={f.attempt_id} second={f.no >= 2} from={cairoDay(f.marked_at)} today={today} />}
            </div>
          ))}
        </Section>
      ) : null}

      {missing.length ? (
        <Section title="New issues that still need their test" count={missing.length}>
          <Table
            rows={missing}
            keyOf={(m) => m.id}
            empty=""
            columns={[
              { label: "Issue", width: "13rem", cell: (m) => <Link className="id" href={`/documents/${m.code}`}>{subjectName(m)}</Link> },
              { label: "Title", cell: (m) => m.title },
              { label: "Waiting", width: "16rem", cell: (m) => `${countOf(m.waiting, "person", "people")} cannot sign until it is approved` },
            ]}
          />
        </Section>
      ) : null}

      <Section title="Tests" count={live.length}>
        <Table rows={live} keyOf={(t) => t.id} empty="No test yet. Documents are read and signed without one." columns={columns} />
      </Section>

      {edit ? (
        <Section title="Write a test">
          <ActionForm action={writeTestAction}>
            <label className="fld">
              <span>For which document issue</span>
              <select name="issue" defaultValue="" required>
                <option value="" disabled>
                  Choose one
                </option>
                {beingWritten.has(0) ? null : <option value="induction">{INDUCTION}</option>}
                {issues.map((i) => (
                  <option key={i.id} value={i.id}>
                    {subjectName(i)}: {i.title}
                  </option>
                ))}
              </select>
              <small>If the document already has a test, the new version starts with its questions.</small>
            </label>
            <button className="btn" type="submit">
              Start writing
            </button>
          </ActionForm>
        </Section>
      ) : null}

      {old.length ? (
        <Section title="Earlier versions" count={old.length}>
          <Table rows={old} keyOf={(t) => t.id} empty="" dim={() => true} columns={columns} />
        </Section>
      ) : null}
    </>
  );
}
