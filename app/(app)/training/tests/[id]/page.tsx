import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { num } from "@/lib/settings";
import { cairoDay, showDate, showTime } from "@/lib/time";
import { attemptsOfTest, testFigures } from "@/lib/training-attempts";
import { getTest, issuesToTest, LEAST_QUESTIONS, mayReadAnswers, questionsOf, subjectName, TEST_STATUS, whyNotApprove } from "@/lib/training-tests";
import { can } from "@/lib/users";
import { countOf } from "@/lib/words";
import { checkTestAction } from "@/server/claude-advice";
import { suggestQuestionsAction } from "@/server/claude-draft";
import { db, requireAny } from "@/server/context";
import { ActionForm, PrintButton } from "@/ui/client";
import { ClaudeCheck } from "@/ui/claude-advice";
import { SuggestQuestions } from "@/ui/suggest-questions";
import { QuestionFields } from "@/ui/question-fields";
import { Facts, PageHead, PrintHead, Section, Table, Tag } from "@/ui/ui";
import { recordListPrint } from "../../../documents/actions";
import { TEST_TAG } from "../../parts";
import { approveTestAction, removeQuestionAction, returnTestAction, saveQuestionAction, sendTestAction, stopTestAction, writeTestAction } from "../actions";

export const metadata = { title: "Training test" };

export default async function TestPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireAny("manageTraining", "seeOverdue");
  const store = db();
  const test = getTest(store, Number((await params).id));
  if (!test) notFound();
  const questions = questionsOf(store, test.id);
  const edit = can(user, "manageTraining");
  const answers = mayReadAnswers(store, user, test);
  const draft = test.status === "draft" && edit;
  const refusal = test.status === "ready" ? whyNotApprove(store, user, test) : null;
  const used = test.approved_at !== null;
  const figures = used ? testFigures(store, test.id) : null;
  const attempts = used ? attemptsOfTest(store, test.id) : [];
  const nextIssue = test.status === "approved" && test.document_id ? issuesToTest(store).filter((i) => i.document_id === test.document_id && i.issue_no >= test.issue_no!).at(-1) : undefined;
  const name = `${subjectName(test)}, test version ${test.version}`;

  return (
    <>
      <PrintHead title={`Training test · ${name}`} by={user.name} />
      <PageHead
        eyebrow="Training test · QAS002-F05"
        code={test.code ? subjectName(test) : undefined}
        title={test.title}
        lead={
          test.status === "draft"
            ? "Write the questions, say where each answer is in the document, then send the test for approval."
            : test.status === "ready"
              ? "The questions are closed while a Quality Approver reads them."
              : test.status === "approved"
                ? "In use. Its questions are never changed: a change is a new version."
                : "No longer used. It stays on record with its attempts and certificates."
        }
      >
        <p className="acts noprint" style={{ marginTop: 14 }}>
          {answers && questions.length ? <PrintButton record={recordListPrint.bind(null, `training test ${name}`)} label="Print the test" /> : null}
          <Link className="btn ghost" href="/training/tests">
            All tests
          </Link>
          {test.code ? (
            <Link className="btn ghost" href={`/documents/${test.code}`}>
              The document
            </Link>
          ) : null}
        </p>
      </PageHead>

      <Facts
        items={[
          ["Status", <Tag key="s" kind={TEST_TAG[test.status]}>{TEST_STATUS[test.status]}</Tag>],
          ["Version", test.version],
          ["Asked each time", test.ask ? (test.ask < questions.length ? `${test.ask} questions, drawn from ${questions.length}` : `All ${questions.length} questions`) : "Chosen when it is sent for approval"],
          ["Pass mark", `${num(store, "P-07")}%`],
          ["Written by", `${test.writer}, ${showTime(test.written_at)}`],
          ...(test.note ? ([[test.version > 1 ? "What changed" : "Note", test.note]] as [string, string][]) : []),
          ...(used ? ([["Approved by", <span key="a">{test.approver}, {showTime(test.approved_at)}<div className="small muted">{test.statement}</div></span>]] as [string, ReactNode][]) : []),
          ...(test.status === "retired" ? ([["Out of use", <span key="r">{test.retirer}, {showTime(test.retired_at)}<div className="small muted">{test.retired_reason}</div></span>]] as [string, ReactNode][]) : []),
        ]}
      />

      {test.returned_note ? (
        <p className="note">
          <b>Returned to change:</b> {test.returned_note}
        </p>
      ) : null}

      <Section title="Questions" count={questions.length}>
        {!answers ? (
          <p className="note">You still have this test to take, so its questions are not shown to you. They open here once you have passed it.</p>
        ) : questions.length ? (
          <ol className="paper">
            {questions.map((q, i) => (
              <li key={q.id} className="q">
                <p className="q-text">
                  <span className="num">{i + 1}</span>
                  <span>{q.text}</span>
                </p>
                <div className="q-body">
                  <ul className="key">
                    {q.answers.map((a) => (
                      <li key={a.text} className={a.right ? "right" : undefined}>
                        {a.text}
                        {a.right ? <span className="micro"> Right</span> : null}
                      </li>
                    ))}
                  </ul>
                  <p className="small muted">
                    {q.place}
                    {q.many ? " · several answers are right" : ""}
                  </p>
                  {draft ? (
                    <details className="panel noprint">
                      <summary className="small">Change this question</summary>
                      <ActionForm action={saveQuestionAction.bind(null, test.id, q.id)}>
                        <QuestionFields q={q} />
                        <button className="btn small" type="submit">
                          Save the question
                        </button>
                      </ActionForm>
                      <ActionForm action={removeQuestionAction.bind(null, q.id)} confirm="Take this question out of the draft?">
                        <button className="btn ghost small" type="submit">
                          Take it out
                        </button>
                      </ActionForm>
                    </details>
                  ) : null}
                </div>
              </li>
            ))}
          </ol>
        ) : (
          <p className="empty">No question yet.</p>
        )}
      </Section>

      {draft ? (
        <Section title="Add a question">
          {test.issue_id ? <SuggestQuestions action={suggestQuestionsAction.bind(null, test.id)} save={saveQuestionAction.bind(null, test.id, null)} /> : null}
          <ActionForm action={saveQuestionAction.bind(null, test.id, null)}>
            <QuestionFields />
            <button className="btn" type="submit">
              Add the question
            </button>
          </ActionForm>
        </Section>
      ) : null}

      {draft ? (
        <Section title="Send for approval">
          {questions.length < LEAST_QUESTIONS ? (
            <p className="note">
              A test has at least {LEAST_QUESTIONS} questions. {countOf(LEAST_QUESTIONS - questions.length, "more is", "more are")} needed.
            </p>
          ) : (
            <ActionForm action={sendTestAction.bind(null, test.id)}>
              <div className="row">
                <label className="fld">
                  <span>Questions each person is asked</span>
                  <input type="number" name="ask" min={LEAST_QUESTIONS} max={questions.length} defaultValue={test.ask >= LEAST_QUESTIONS && test.ask <= questions.length ? test.ask : questions.length} required />
                  <small>Fewer than {questions.length} draws a different set for each person.</small>
                </label>
                <label className="fld">
                  <span>{test.version > 1 ? `What changed since version ${test.version - 1}` : "Note for the approver"}</span>
                  <input name="note" defaultValue={test.note} required={test.version > 1} />
                </label>
              </div>
              <button className="btn" type="submit">
                Send for approval
              </button>
            </ActionForm>
          )}
        </Section>
      ) : null}

      {test.status === "ready" && edit ? (
        <Section title="Approval">
          {test.issue_id && answers ? (
            <ClaudeCheck
              action={checkTestAction.bind(null, test.id)}
              label="Check the questions against the final text"
              intro="AEGIS names a place the final text does not have; Claude reads each question and its answers against the text."
              none="Every question fits the final text."
            />
          ) : null}
          {refusal ? (
            <p className="note">{refusal}</p>
          ) : (
            <ActionForm action={approveTestAction.bind(null, test.id)}>
              <p className="small">
                Signing records: <b>&ldquo;I have read every question and its right answer, and I approve the test of {subjectName(test)}, version {test.version}.&rdquo;</b> From then on this training is signed only after the test is passed.
              </p>
              <label className="fld">
                <span>Your password, to sign</span>
                <input type="password" name="password" autoComplete="current-password" required />
              </label>
              <button className="btn" type="submit">
                Sign and approve
              </button>
            </ActionForm>
          )}
          <details className="panel noprint" style={{ marginTop: 14 }}>
            <summary>Return it to change</summary>
            <ActionForm action={returnTestAction.bind(null, test.id)}>
              <label className="fld">
                <span>What to change</span>
                <textarea name="reason" required minLength={5} />
              </label>
              <button className="btn ghost" type="submit">
                Return the test
              </button>
            </ActionForm>
          </details>
        </Section>
      ) : null}

      {figures ? (
        <Section title="How it does" count={attempts.length ? countOf(attempts.length, "attempt") : undefined}>
          {attempts.length ? (
            <>
              <div className="figs">
                <div className="fig">
                  <b className="ink">{figures.people}</b>
                  <span className="micro">People tested</span>
                </div>
                <div className="fig">
                  <b className="ink">{figures.firstPct === null ? "" : `${figures.firstPct}%`}</b>
                  <span className="micro">Passed the first time</span>
                </div>
                <div className="fig">
                  <b className={figures.notYet ? undefined : "ink"}>{figures.notYet}</b>
                  <span className="micro">Not passed yet</span>
                </div>
              </div>
              {answers ? (
                <>
                  {test.issue_id && (edit || can(user, "approveQuality")) ? (
                    <ClaudeCheck
                      action={checkTestAction.bind(null, test.id)}
                      label="Check the questions against how people answer"
                      intro="AEGIS names a question where most people chose the same wrong answer; Claude reads it against the text and says whether the text reads two ways."
                      none="No question stands out."
                    />
                  ) : null}
                  <p className="sub">The questions, hardest first</p>
                  <Table
                    rows={figures.questions.filter((q) => q.asked)}
                    keyOf={(q) => q.id}
                    empty=""
                    columns={[
                      { label: "Question", cell: (q) => q.text },
                      { label: "Where", width: "18%", cell: (q) => q.place },
                      { label: "Answered right", width: "11rem", cell: (q) => `${q.right} of ${q.asked}, ${q.pct}%` },
                    ]}
                  />
                </>
              ) : null}
              <p className="sub">Attempts</p>
              <Table
                rows={attempts}
                keyOf={(a) => a.id}
                empty=""
                columns={[
                  { label: "Person", cell: (a) => <Link href={`/training/record/${encodeURIComponent(a.hr_id)}`}>{a.name}</Link> },
                  { label: "Attempt", width: "6rem", cell: (a) => a.no },
                  { label: "Day", width: "9rem", cell: (a) => showDate(cairoDay(a.marked_at ?? a.started_at)) },
                  { label: "Right", width: "8rem", cell: (a) => (a.marked_at ? `${a.right_count} of ${a.asked}` : "") },
                  { label: "Result", width: "11rem", cell: (a) => (!a.marked_at ? <Tag kind="draft">Not sent yet</Tag> : <Tag kind={a.passed ? "passed" : "failed"}>{a.score}%, {a.passed ? "passed" : "not passed"}</Tag>) },
                  { label: "Paper", width: "6rem", cell: (a) => (a.marked_at && answers ? <Link href={`/training/attempt/${a.id}`}>Open</Link> : null) },
                ]}
              />
            </>
          ) : (
            <p className="empty">Nobody has taken it yet.</p>
          )}
        </Section>
      ) : null}

      {edit && test.status !== "retired" ? (
        <Section title="Change or stop">
          {test.status === "approved" ? (
            <>
              <ActionForm action={writeTestAction}>
                <input type="hidden" name="issue" value={test.document_id ? (nextIssue?.id ?? "") : "induction"} />
                <p className="small">
                  {test.document_id && nextIssue && nextIssue.id !== test.issue_id ? `A version for issue ${String(nextIssue.issue_no).padStart(2, "0")} starts with these questions.` : "A new version starts with these questions, and this one stays in use until it is approved."}
                </p>
                {!test.document_id || nextIssue ? (
                  <button className="btn ghost" type="submit">
                    Write the next version
                  </button>
                ) : (
                  <p className="small muted">The document has no issue in review, approved or Effective.</p>
                )}
              </ActionForm>
              {can(user, "approveQuality") ? (
                <details className="panel noprint" style={{ marginTop: 14 }}>
                  <summary>Take the test off this {test.document_id ? "document" : "training"}</summary>
                  <ActionForm action={stopTestAction.bind(null, test.id)} confirm="Take the test out of use? It is then signed without a test.">
                    <p className="small">{test.document_id ? `${test.code} is then read and signed without a test, this issue and every later one.` : "The induction is then recorded without a test."} Attempts and certificates stay on record.</p>
                    <label className="fld">
                      <span>Reason</span>
                      <input name="reason" required minLength={5} />
                    </label>
                    <button className="btn warn" type="submit">
                      Take it off
                    </button>
                  </ActionForm>
                </details>
              ) : null}
            </>
          ) : (
            <details className="panel noprint">
              <summary>Drop this draft</summary>
              <ActionForm action={stopTestAction.bind(null, test.id)} confirm="Drop this draft? It stays on record and cannot be used again.">
                <label className="fld">
                  <span>Reason</span>
                  <input name="reason" required minLength={5} />
                </label>
                <button className="btn warn" type="submit">
                  Drop the draft
                </button>
              </ActionForm>
            </details>
          )}
        </Section>
      ) : null}
    </>
  );
}
