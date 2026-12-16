import Link from "next/link";
import { notFound } from "next/navigation";
import { showTime } from "@/lib/time";
import { getAttempt, markedPaper, retrainingAfter } from "@/lib/training-attempts";
import { getTest, mayReadAnswers, subjectName } from "@/lib/training-tests";
import { getUser } from "@/lib/users";
import { db, requireAny } from "@/server/context";
import { PrintButton } from "@/ui/client";
import { Facts, PageHead, PrintHead, Section, Tag } from "@/ui/ui";
import { recordListPrint } from "../../../documents/actions";
import { MarkedPaper } from "../../parts";

export const metadata = { title: "Test paper" };

/** TR-16: one marked paper, for Quality and the Inspector: what was asked, in the order it was asked, and what was answered. */
export default async function AttemptPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireAny("manageTraining", "seeOverdue");
  const store = db();
  const attempt = getAttempt(store, Number((await params).id));
  const test = attempt ? getTest(store, attempt.test_id) : null;
  if (!attempt?.marked_at || !test || !mayReadAnswers(store, user, test)) notFound();
  const person = getUser(store, attempt.user_id)!;
  const after = retrainingAfter(store, attempt.id);
  const name = `${person.name}, ${subjectName(test)}, attempt ${attempt.no}`;

  return (
    <>
      <PrintHead title={`Test paper · ${name}`} by={user.name} />
      <PageHead eyebrow={`Test paper · attempt ${attempt.no} · QAS002-F05`} title={person.name} lead={`${subjectName(test)}: ${test.title}. Test version ${test.version}, approved by ${test.approver}.`}>
        <p className="acts noprint" style={{ marginTop: 14 }}>
          <PrintButton record={recordListPrint.bind(null, `test paper of ${name}`)} label="Print the paper" />
          <Link className="btn ghost" href={`/training/record/${encodeURIComponent(person.hr_id)}`}>
            Training record
          </Link>
          <Link className="btn ghost" href={`/training/tests/${test.id}`}>
            The test
          </Link>
        </p>
      </PageHead>
      <Facts
        items={[
          ["Result", <Tag key="r" kind={attempt.passed ? "passed" : "failed"}>{attempt.score}%, {attempt.passed ? "passed" : "not passed"}</Tag>],
          ["Right answers", `${attempt.right_count} of ${attempt.asked}`],
          ["Pass mark that day", `${attempt.pass_mark}%`],
          ["Opened", showTime(attempt.started_at)],
          ["Marked", showTime(attempt.marked_at)],
          ...(after ? ([["Retraining after it", `${after.trainer}, recorded by ${after.recorder}. ${after.covered}`]] as [string, string][]) : []),
        ]}
      />
      <Section title="Questions as asked" count={attempt.asked}>
        <MarkedPaper rows={markedPaper(store, attempt)} showRight />
      </Section>
    </>
  );
}
