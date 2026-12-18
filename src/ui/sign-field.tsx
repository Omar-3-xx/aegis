/**
 * AC-12: the person's own password, entered again at the moment of an approval, a decision or a closure. With their
 * name, the time and what it means, it is the electronic signature, kept in the audit trail.
 */
export function SignField() {
  return (
    <div className="row">
      <label className="fld">
        <span>Your password, to sign</span>
        <input type="password" name="password" autoComplete="current-password" required />
      </label>
    </div>
  );
}
