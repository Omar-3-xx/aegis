import Link from "next/link";
import type { ReactNode } from "react";
import { AREAS, ASKED_FOR, CLASSES as CHANGE_CLASSES, WHAT_MAJOR, type Area, type ChangeType } from "@/lib/change-control";
import { suggestedAssessors, sopsTouched, touchedSaid } from "@/lib/change-names";
import { CAUSES, repeatsAsked, type DvLine } from "@/lib/deviation";
import { DISPOSITIONS, stockSaid, type NcLine } from "@/lib/nonconformance";
import { similarCapas } from "@/lib/capa";
import { isQuality, recordByNumber, recordHref, seenRecord, type QaRecord } from "@/lib/quality-record";
import { askedBack, OUTCOMES } from "@/lib/small-path";
import type { Db } from "@/lib/store/db";
import { cairoDay, showDate } from "@/lib/time";
import type { User } from "@/lib/users";
import type { lateTraining } from "@/lib/training-block";
import { decideMinorAction, decideStockAction, endChangeAction, sendMinorAction, sortChangeAction } from "../../app/(app)/navigator/small-actions";
import { ActionForm } from "./client";
import { AttachFields, Pick } from "./issue-forms";
import { Lines, Long, options, people, Send, Short, Tick } from "./quality-forms";
import { SignField } from "./sign-field";
import { clock, When } from "./step-parts";
import { Facts } from "./ui";

/** The forms of the small path (DV-14, RL-13, CC-11): what is small is written once and decided once. Server components: no script reaches the browser from here. */
type Late = ReturnType<typeof lateTraining>;
type Answer = { value: string; name: string; means?: string };

/** One answer out of a few, each saying what follows from it. A box that only one answer needs is shown with that answer (GEN-06). */
export function Answers({ name, label, list, optional }: { name: string; label: string; list: Answer[]; optional?: boolean }) {
  return (
    <div className="fld" role="radiogroup" aria-label={label}>
      <span>{label}</span>
      <div className="pick">
        {list.map((a) => (
          <label key={a.value}>
            <input type="radio" name={name} value={a.value} required={!optional} />
            {a.name}
            {a.means ? <small>{a.means}</small> : null}
          </label>
        ))}
      </div>
    </div>
  );
}

/** CA-02: the CAPAs that look like the one a decision may open, read before it is. Only what was shown here is ever called a different problem. */
export function Alike({ store, user, of, from }: { store: Db; user: User; of: { title: string; touches: string }; from?: string }) {
  const found = similarCapas(store, { ...of, issueId: null }, cairoDay()).filter((a) => seenRecord(store, user, "capa", a.id));
  if (!found.length) return null;
  return (
    <div className="note">
      <b>AEGIS found {found.length === 1 ? "a CAPA that looks" : "CAPAs that look"} like it.</b>
      {found.map((a) => <div key={a.id}><Link href={`/navigator/capa/${a.number}`}>{a.number}</Link>, {a.closed_on ? `closed ${showDate(a.closed_on)}` : "open"}: {a.title}</div>)}
      <div className="small muted">{from ?? "When one of them covers this, say so with its number."} A new CAPA says that this is a different problem.</div>
      <input type="hidden" name="alike" value={found.map((a) => a.number).join(" ")} />
    </div>
  );
}

// ── A minor deviation ──

/** DV-14: the cause and what was done about it, on one form, sent once. */
export function MinorForm({ user, r }: { user: User; r: DvLine }) {
  const i = r.dev.investigation, asked = askedBack(r);
  return (
    <>
      {asked ? <p className="note"><b>{asked.by} asks, {clock(asked.at)}:</b> <Lines>{asked.words}</Lines></p> : null}
      <ActionForm action={sendMinorAction.bind(null, r.id)} confirm={`Send ${r.number}? What it says is locked after it.`}>
        <Long name="cause" label="What caused it?" hint="Such as: the old form was still in the folder. Human error is never a cause on its own." value={i.cause} rows={3} required />
        <Pick name="category" label="What kind of cause" value={i.category ?? null} options={options(CAUSES)} required />
        <div className="if-people">
          <Long name="why" label="Why was the error possible?" hint="An unclear procedure, missing training, the design of a form or a screen, the workload." value={i.why} rows={2} />
        </div>
        <Long name="correction" label="What did you do about it?" value={i.correction} rows={3} required />
        <When label="When it was put right" />
        <AttachFields folded="Add a paper or a photo" />
        {isQuality(user) ? <Tick name="checked">I checked that the report is complete and the correction is done (QAS006, step 8). Whoever checks it never closes it.</Tick> : null}
        <Send>Send it to a Quality Approver</Send>
        <p className="small muted">It is minor, so nothing else is asked. When something is missing, it comes back to you with a question.</p>
      </ActionForm>
    </>
  );
}

/** DV-14: is this enough? One decision, one signature. */
export function MinorDecision({ store, user, r, late }: { store: Db; user: User; r: DvLine; late: Late }) {
  const i = r.dev.investigation, earlier = repeatsAsked(r);
  return (
    <>
      <Facts
        items={[
          ["The cause", <Lines key="c">{[i.cause, i.why].filter(Boolean).join("\n")}</Lines>],
          ["Kind of cause", CAUSES[i.category as keyof typeof CAUSES] ?? ""],
          ["What was done", <Lines key="f">{i.correction}</Lines>],
          ["Checked complete", r.step("checked") ? `${r.step("checked")?.by}, ${clock(r.step("checked")?.at)}` : ""],
        ]}
      />
      <ActionForm action={decideMinorAction.bind(null, r.id)} confirm={`Sign the decision on ${r.number}?`}>
        {earlier.length ? (
          <div className="unless-back">
            <p className="note"><b>It happened before.</b> In the same department, with the same kind of cause, in the twelve months before: <Numbers store={store} numbers={earlier} />. The same cause raises it to major.</p>
            <Answers name="same" label="Is it the same cause?" list={[{ value: "no", name: "No, another cause", means: "It stays minor" }, { value: "yes", name: "Yes, the same cause", means: "It is raised to major, and investigated in depth" }]} />
            <Long name="sameWhy" label="How you know" rows={2} max={2000} />
          </div>
        ) : null}
        <Alike store={store} user={user} of={r} />
        <Answers name="outcome" label="Is this enough?" list={[
          { value: "none", name: OUTCOMES.none, means: "The correction is enough, and the cause is gone" },
          { value: "capa", name: OUTCOMES.capa, means: "The cause can come back, here or somewhere else" },
          { value: "covered", name: OUTCOMES.covered, means: "That CAPA puts the same cause right" },
          { value: "back", name: OUTCOMES.back, means: `To ${r.dev.lead ?? r.owner}. Nothing that was written is lost` },
        ]} />
        <div className="if-covered"><Short name="capa" label="The number of that CAPA" hint="Such as CAPA-2026-001." max={20} /></div>
        <div className="if-capa"><Pick name="capaOwner" label="Who follows the CAPA" value={null} options={people(store)} /></div>
        <Long name="reason" label="Why, in a line. Or your question, when it goes back" rows={2} max={2000} required />
        <SignField late={late} />
        <Send>Sign the decision</Send>
      </ActionForm>
    </>
  );
}
const Numbers = ({ store, numbers }: { store: Db; numbers: string[] }) => numbers.map((n, k) => {
  const q = recordByNumber(store, n);
  return <span key={n}>{k ? ", " : ""}{q ? <Link href={recordHref(q)}>{n}</Link> : n}</span>;
});

// ── A small quantity that is not for sale ──

/** RL-13: the risk, the cause and what happens to the stock, in one decision with one signature. */
export function StockDecision({ r, late }: { r: NcLine; late: Late }) {
  const release = r.report.stage === "receipt" || r.report.stage === "return";
  const what = (Object.keys(DISPOSITIONS) as (keyof typeof DISPOSITIONS)[]).filter((d) => d !== "release" || release);
  return (
    <ActionForm action={decideStockAction.bind(null, r.id)} confirm={`Sign the decision on the stock of ${r.number}?`}>
      <p><b>{stockSaid(r.stock)}</b> of {r.report.product}, set apart by {r.report.finder}. This is for stock that touches no other batch and nobody outside Sato. Anything wider is assessed in its own parts, under this form.</p>
      <Long name="risk" label="The risk to patients, and why no other stock is touched" rows={2} required />
      <Long name="cause" label="What caused it?" rows={2} required />
      <Short name="evidence" label="What shows it" hint="Such as: the photos, the receiving form, the store's log." max={500} required />
      <Answers name="disposition" label="What happens to them?" list={what.map((value) => ({ value, name: DISPOSITIONS[value].label, means: DISPOSITIONS[value].when }))} />
      <Long name="reason" label="Why, in a line" rows={2} required />
      <Answers name="needs" label="Does the cause need a CAPA?" list={[{ value: "none", name: "No" }, { value: "covered", name: "An open CAPA covers it" }, { value: "later", name: "Yes", means: "Open it from this report next" }]} />
      <div className="if-covered"><Short name="capa" label="The number of that CAPA" hint="Such as CAPA-2026-001." max={20} /></div>
      <div className="unless-later"><Long name="capaWhy" label="Why no other action is needed" rows={2} max={2000} /></div>
      <SignField late={late} />
      <Send>Sign the decision</Send>
    </ActionForm>
  );
}

/** RL-13: how many of each batch the decision was carried out on. AEGIS sets them against what was set apart. */
export const Carried = ({ r }: { r: NcLine }) => (
  <div className="row">
    {r.stock.map((l) => <Short key={l.id} name={`carried_${l.id}`} label={`Batch ${l.batch}: how many ${l.unit}`} hint={`${l.quantity.toLocaleString("en")} set apart.`} max={12} required />)}
  </div>
);

// ── A change ──

/** CC-11: it is a change, its class and whom it touches, said at once by a Quality Approver. */
export function ChangeSort({ store, r, type, children }: { store: Db; r: QaRecord; type: ChangeType; children?: ReactNode }) {
  const always = ASKED_FOR[type], who = people(store);
  // CC-13: a name beside each part, with why. Whoever classifies it sends the form, and every name can be changed.
  const names = suggestedAssessors(store, r, type), touched = sopsTouched(store, r);
  const pick = (a: Area) => {
    const s = names[a], must = always.includes(a) || (a === "documents" && touched.length > 0);
    return <Pick key={a} name={`ask_${a}`} label={AREAS[a]} value={must && s ? s.person.id : null} hint={s ? `${s.person.name} ${s.why}.` : undefined} empty={always.includes(a) ? "Choose" : "Not touched"} options={who} required={always.includes(a)} />;
  };
  return (
    <ActionForm action={sortChangeAction.bind(null, r.id)}>
      {children}
      <Pick name="class" label="Class" hint={WHAT_MAJOR} value={null} options={options(CHANGE_CLASSES)} required />
      <Short name="reason" label="Why it has that class" max={2000} required />
      <p><b>Who assesses its effect on each of these.</b> For this kind of change the first {always.length} are always assessed. AEGIS put a name beside each it could, with why: look at them, and choose a person for any other it touches.</p>
      {touched.map((s) => <p key={s.code} className="small">{touchedSaid(s)}.</p>)}
      <div className="row">{always.map(pick)}</div>
      <div className="row">{(Object.keys(AREAS) as Area[]).filter((a) => !always.includes(a)).map(pick)}</div>
      <Send>It is a change: classify it, and ask these people</Send>
    </ActionForm>
  );
}

/** CC-11: a minor change that worked is reviewed and closed with one signature. */
export const ChangeEnd = ({ id, number, late }: { id: number; number: string; late: Late }) => (
  <ActionForm action={endChangeAction.bind(null, id)} confirm={`Close ${number}?`}>
    <Long name="review" label="It did what it was meant to do: what shows it" hint="With the batches, the records or the figures that were looked at. After this, nothing in it can be changed." rows={3} max={2000} required />
    <SignField late={late} />
    <Send>It worked: sign and close the change</Send>
  </ActionForm>
);
