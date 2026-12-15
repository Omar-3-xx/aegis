import Link from "next/link";
import { notFound } from "next/navigation";
import { canGiveFeedback, feedbackOn, getFeedback } from "@/lib/feedback";
import { seenDocument } from "@/lib/navigator";
import { cairoDay, showDate, showTime } from "@/lib/time";
import { can } from "@/lib/users";
import { db, requireUser } from "@/server/context";
import { ActionForm } from "@/ui/client";
import { Section } from "@/ui/bar";
import { Facts, Table, Tag } from "@/ui/ui";
import { answerAction, feedbackAction } from "../actions";

export const metadata = { title: "Feedback" };

/** NV-09: what a reader tells Document Control about a document, and the answer. */
export default async function FeedbackPage({ searchParams }: { searchParams: Promise<{ doc?: string; id?: string }> }) {
  const user = await requireUser();
  const store = db();
  const { doc: code, id } = await searchParams;
  const all = can(user, "readAllIssues");

  if (id) {
    const f = getFeedback(store, Number(id));
    if (!f || (!all && f.from_user_id !== user.id)) notFound();
    return (
      <Section title="Feedback">
        <Facts
          items={[
            ["Document", <Link key="d" href={`/navigator?doc=${f.code}`}><span className="id">{f.code}</span> {f.title}</Link>],
            ["Issue it was about", String(f.issue_no).padStart(2, "0")],
            ["From", `${f.from_name}, ${showTime(f.given_at)}`],
            ["Feedback", <span key="m" style={{ whiteSpace: "pre-line" }}>{f.message}</span>],
            ["Answer", f.answer ? <span key="a" style={{ whiteSpace: "pre-line" }}>{f.answer}</span> : f.due_on < cairoDay() ? <Tag key="w" kind="overdue">{`Was due ${showDate(f.due_on)}`}</Tag> : `Waiting. Due ${showDate(f.due_on)}`],
            ...(f.answered_at ? ([["Answered by", `${f.answered_by_name}, ${showTime(f.answered_at)}`]] as [string, string][]) : []),
          ]}
        />
        {!f.answered_at && can(user, "manageDocuments") ? (
          <div style={{ marginTop: 18 }}>
            <ActionForm action={answerAction}>
              <input type="hidden" name="feedback" value={f.id} />
              <label className="fld">
                <span>Your answer</span>
                <textarea name="answer" minLength={3} maxLength={2000} rows={4} required />
                <small>It cannot be changed afterwards. If the document must change, say so and open the request with QAS001-F01.</small>
              </label>
              <button className="btn" type="submit">
                Send the answer
              </button>
            </ActionForm>
          </div>
        ) : null}
      </Section>
    );
  }

  const doc = code ? seenDocument(store, user, code) : null;
  if (!doc || !canGiveFeedback(user)) notFound();
  const given = feedbackOn(store, doc.code).filter((f) => all || f.from_user_id === user.id);
  return (
    <>
      <Section title={`Feedback on ${doc.shownCode}`}>
        <p>
          <Link href={`/navigator?doc=${doc.code}`}>{doc.title}</Link>
        </p>
        <ActionForm action={feedbackAction.bind(null, doc.code)}>
          <label className="fld">
            <span>What should Document Control know?</span>
            <textarea name="message" minLength={3} maxLength={2000} rows={5} required />
            <small>An unclear step, a mistake, a better way. It goes into the record with your name and cannot be changed afterwards. An adverse event is never reported here: tell Pharmacovigilance at once.</small>
          </label>
          <button className="btn" type="submit">
            Send
          </button>
        </ActionForm>
      </Section>
      {given.length ? (
        <Section title={all ? "Earlier Feedback" : "Your Earlier Feedback"} count={given.length}>
          <Table
            rows={given}
            keyOf={(f) => f.id}
            empty=""
            columns={[
              { label: "Given", width: "11rem", cell: (f) => <Link href={`/navigator/feedback?id=${f.id}`}>{showTime(f.given_at)}</Link> },
              { label: "From", width: "10rem", cell: (f) => f.from_name },
              { label: "Feedback", cell: (f) => f.message },
              { label: "Answer", cell: (f) => f.answer ?? <span className="muted">Waiting</span> },
            ]}
          />
        </Section>
      ) : null}
    </>
  );
}
