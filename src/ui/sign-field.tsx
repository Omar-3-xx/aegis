import { lateTrainingText, type LateTraining } from "@/lib/training-block";

/**
 * AC-12: the person's own password, entered again at the moment of an approval, a decision or a closure. With their
 * name, the time and what it means, it is the electronic signature, kept in the audit trail. TR-20: while the person's
 * training on the SOP of the step is overdue, they are told so before they type it; the step itself refuses too.
 */
export function SignField({ late = [] }: { late?: LateTraining[] }) {
  return (
    <>
      {late.length ? <p className="note" role="alert">{lateTrainingText(late)}</p> : null}
      <div className="row">
        <label className="fld">
          <span>Your password, to sign</span>
          <input type="password" name="password" autoComplete="current-password" required />
        </label>
      </div>
    </>
  );
}
