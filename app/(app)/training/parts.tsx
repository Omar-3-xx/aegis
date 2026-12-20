import type { TestStatus } from "@/lib/training-tests";
import type { Marked } from "@/lib/training-attempts";
import { ActionForm } from "@/ui/client";
import { confirmReadAction } from "./actions";
import { retrainingAction } from "./tests/actions";

/** The parts shared by the training screens. */
export const TEST_TAG: Record<TestStatus, string> = { draft: "draft", ready: "open", approved: "effective", retired: "obsolete" };
export const CERTIFICATE_TAG = { valid: "passed", earlier: "superseded", expired: "overdue", withdrawn: "failed" } as const;

/** The last step of reading a document: the person signs with their own password (TR-06). */
export function SignForm({ trainingId, step }: { trainingId: number; step: number }) {
  return (
    <ActionForm action={confirmReadAction.bind(null, trainingId)} className="f">
      <label className="check">
        <input type="checkbox" required />
        <span>{step} · I have read and understood this document.</span>
      </label>
      <div className="row">
        <label className="fld">
          <span>{step + 1} · Your password, to sign</span>
          <input type="password" name="password" autoComplete="current-password" required />
        </label>
      </div>
      <button className="btn" type="submit">
        Sign: read and understood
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
export function MarkedPaper({ rows, showRight }: { rows: Marked[]; showRight: boolean }) {
  return (
    <ol className="paper">
      {rows.map((m, i) => (
        <li key={m.id} className="q">
          <p className="q-text">
            <span className="num">{i + 1}</span>
            <span>{m.text}</span>
          </p>
          <div className="q-body">
            <p className={m.right ? "q-mark" : "q-mark wrong"}>{m.right ? "Right" : "Wrong"}</p>
            <p>
              <span className="muted">Answered:</span> {m.chosen.join("; ")}
            </p>
            {showRight && !m.right ? (
              <p>
                <span className="muted">Right answer:</span> {m.correct.join("; ")}
              </p>
            ) : null}
            {m.right ? null : <p className="small muted">Read again: {m.place}</p>}
          </div>
        </li>
      ))}
    </ol>
  );
}
