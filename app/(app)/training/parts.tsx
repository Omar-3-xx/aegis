import type { Say } from "@/lib/arabic";
import type { TestStatus } from "@/lib/training-tests";
import type { Marked } from "@/lib/training-attempts";
import { ActionForm } from "@/ui/client";
import { confirmReadAction } from "./actions";
import { retrainingAction } from "./tests/actions";

/** The parts shared by the training screens. */
export const TEST_TAG: Record<TestStatus, string> = { draft: "draft", ready: "open", approved: "effective", retired: "obsolete" };
export const CERTIFICATE_TAG = { valid: "passed", earlier: "superseded", expired: "overdue", withdrawn: "failed" } as const;
export const CERTIFICATE_AR = { valid: "سارية", earlier: "لإصدار سابق", expired: "منتهية", withdrawn: "مسحوبة" } as const;

/**
 * The last step of reading a document: the person signs with their own password (TR-06). What is recorded is the one English
 * sentence of the training record, so an Arabic page shows it too (GEN-16).
 */
export function SignForm({ trainingId, step, say = (en) => en }: { trainingId: number; step: number; say?: Say }) {
  return (
    <ActionForm action={confirmReadAction.bind(null, trainingId)} className="f">
      <label className="check">
        <input type="checkbox" required />
        <span>
          {step} · {say("I have read and understood this document.", "قرأت هذه الوثيقة وفهمتها.")}
          {say("", "ar") ? (
            <small className="muted">
              {" "}
              تُسجَّل بالإنجليزية: <bdi lang="en">I have read and understood this document.</bdi>
            </small>
          ) : null}
        </span>
      </label>
      <div className="row">
        <label className="fld">
          <span>
            {step + 1} · {say("Your password, to sign", "كلمة المرور الخاصة بك، وهي توقيعك")}
          </span>
          <input type="password" name="password" autoComplete="current-password" required />
        </label>
      </div>
      <button className="btn" type="submit">
        {say("Sign: read and understood", "توقيع: قرأت وفهمت")}
      </button>
    </ActionForm>
  );
}

/** TR-17: what Quality records after a test that was not passed. */
export function RetrainingForm({ attemptId, second, from, today }: { attemptId: number; second: boolean; from: string; today: string }) {
  return (
    <details className="panel noprint">
      <summary>Record the retraining</summary>
      <ActionForm action={retrainingAction.bind(null, attemptId)}>
        <div className="row">
          <label className="fld">
            <span>Given on</span>
            <input type="date" name="givenOn" min={from} max={today} required />
          </label>
          <label className="fld">
            <span>Who gave it</span>
            <input name="trainer" required minLength={3} />
          </label>
        </div>
        <label className="fld">
          <span>What it covered</span>
          <textarea name="covered" required minLength={5} />
        </label>
        {second ? (
          <label className="fld">
            <span>Raised to HR and the department manager on</span>
            <input type="date" name="raisedOn" min={from} max={today} required />
            <small>QAS002 asks for this after a second test that was not passed.</small>
          </label>
        ) : null}
        <button className="btn" type="submit">
          Record and open the next attempt
        </button>
      </ActionForm>
    </details>
  );
}

/** A marked paper: each question with what was answered, and the right answer where the reader may see it. */
export function MarkedPaper({ rows, showRight, say = (en) => en }: { rows: Marked[]; showRight: boolean; say?: Say }) {
  return (
    <ol className="paper">
      {rows.map((m, i) => (
        <li key={m.id} className="q">
          <p className="q-text">
            <span className="num">{i + 1}</span>
            <span dir="auto">{m.text}</span>
          </p>
          <div className="q-body">
            <p className={m.right ? "q-mark" : "q-mark wrong"}>{m.right ? say("Right", "صحيحة") : say("Wrong", "خطأ")}</p>
            <p>
              <span className="muted">{say("Answered:", "إجابتك:")}</span> <bdi>{m.chosen.join("; ")}</bdi>
            </p>
            {showRight && !m.right ? (
              <p>
                <span className="muted">{say("Right answer:", "الإجابة الصحيحة:")}</span> <bdi>{m.correct.join("; ")}</bdi>
              </p>
            ) : null}
            {m.right ? null : <p className="small muted">{say("Read again:", "اقرأ مرة أخرى:")} <bdi>{m.place}</bdi></p>}
          </div>
        </li>
      ))}
    </ol>
  );
}
