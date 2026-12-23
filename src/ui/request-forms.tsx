import Link from "next/link";
import { sayIn, type Lang } from "@/lib/arabic";
import { effectiveIssue, endingWith, getDocument, getDocumentById, notRead, RETENTION_LABELS, worksWith } from "@/lib/documents";
import { visibleDocuments } from "@/lib/navigator";
import { nearTitles } from "@/lib/near-titles";
import { departments } from "@/lib/settings";
import { approversOf, decides, signedHere, startWith, wantsPaper, type SopRequest } from "@/lib/sop-requests";
import type { Db } from "@/lib/store/db";
import { cairoDay } from "@/lib/time";
import { jobTitles } from "@/lib/training";
import type { User } from "@/lib/users";
import { decideRequestAction, startRequestAction } from "../../app/(app)/documents/requests/actions";
import { ActionForm } from "./client";
import { Pick } from "./issue-forms";
import { Long, options, people, Send, Short } from "./quality-forms";
import { SignField } from "./sign-field";
import { Answers } from "./small-path-parts";

/** The forms of a request for an SOP (DC-45, DC-46), for whoever decides it and for Document Control. Server components: no script reaches the browser from here. */

/** The signed form and the day it was signed. */
const Signed = () => (
  <div className="row">
    <label className="fld">
      <span>Scan of the signed form</span>
      <input type="file" name="scan" accept="application/pdf,image/png,image/jpeg" required />
      <small>PDF, PNG or JPEG, up to 25 MB.</small>
    </label>
    <Short name="signedOn" type="date" label="Signed on" value={cairoDay()} required />
  </div>
);
export const PrintForm = ({ r, lang = "en" }: { r: SopRequest; lang?: Lang }) => (
  <a className="btn ghost" href={`/documents/requests/${r.number}/paper`} target="_blank" rel="noopener">
    {sayIn(lang)("Print form QAS001-F01", "طباعة نموذج QAS001-F01")}
  </a>
);

const ASKED = {
  new: { ask: "Does Sato need this SOP?", yes: "Yes, write it", then: "Document Control opens its first issue, with everything filled in", no: "It ends here" },
  change: { ask: "Does it need this change?", yes: "Yes, change it", then: "Document Control opens its next issue. The one in use stays until that is signed", no: "The document stays as it is" },
  cancel: { ask: "Is it no longer needed?", yes: "Yes, cancel it", then: "It ends the moment you record this, and its code is never given again", no: "It stays in use" },
} as const;

/** DC-45: do we need it? Signed once: by hand on the filled form, whose scan is kept, or in AEGIS once Quality chose that (P-11). */
export function DecideForm({ store, user, r }: { store: Db; user: User; r: SopRequest }) {
  const here = signedHere(store), said = ASKED[r.kind], own = decides(user);
  const who = approversOf(store);
  return (
    <ActionForm action={decideRequestAction.bind(null, r.number)} confirm={r.kind === "cancel" ? `Record the decision on ${r.code}? Once it is cancelled, it does not come back.` : undefined}>
      {here ? null : (
        <>
          <p className="small">AEGIS filled in form QAS001-F01 from what was written. It is signed by hand, once, and its scan is kept here.</p>
          <p className="acts">
            <PrintForm r={r} />
          </p>
        </>
      )}
      <Answers name="yes" label={said.ask} list={[{ value: "yes", name: said.yes, means: said.then }, { value: "no", name: "No", means: r.asked_by === user.id ? said.no : `${said.no}, and ${r.asker} reads your reason` }]} />
      <div className="if-no">
        <Long name="reason" label="Why not, in a line or two" hint={r.asked_by === user.id ? undefined : `${r.asker} reads these words.`} rows={2} max={2000} />
      </div>
      {r.kind === "cancel" ? <FormsAfterwards store={store} r={r} /> : null}
      {here ? <SignField /> : <Signed />}
      {here || own ? null : (
        <Pick name="approver" label="Signed by" hint="You record it. The decision stands in their name." value={who.length === 1 ? who[0].id : null} options={who.map((u) => ({ value: u.id, label: `${u.name}, ${u.job_title}` }))} required />
      )}
      <Send>{here ? "Sign the decision" : "Record the decision"}</Send>
    </ActionForm>
  );
}

/**
 * DC-49: its forms end with it. One that another document names is asked about, and nobody finds that out at an inspection. It
 * stays only for a document that is in use, and what AEGIS could not read is said before the decision.
 */
function FormsAfterwards({ store, r }: { store: Db; r: SopRequest }) {
  const doc = getDocumentById(store, r.document_id!)!;
  const forms = endingWith(store, doc).map((f) => ({ f, others: worksWith(store, f, doc.id) }));
  if (!forms.length) return null;
  const unread = notRead(store, doc.id);
  const inUse = (code: string) => !!effectiveIssue(store, getDocument(store, code)!.id);
  const alone = forms.filter((x) => !x.others.length), shared = forms.filter((x) => x.others.length);
  const titleOf = (code: string) => (store.prepare("SELECT title FROM documents WHERE code = ?").get(code) as { title: string }).title;
  return (
    <div className="if-yes">
      {alone.length ? (
        <p className="small">
          <b>These end with it:</b> {alone.map(({ f }) => `${f.code} ${f.title}`).join("; ")}. Their open training ends too, and their printed copies are asked back.
        </p>
      ) : null}
      {shared.map(({ f, others }) => (
        <Pick
          key={f.id} name={`form:${f.code}`} label={`${f.code} ${f.title}`} hint={`${others.join(", ")} also ${others.length === 1 ? "names" : "name"} it.${others.every(inUse) ? "" : " It stays only for a document that is in use."}`} value={others.find(inUse) ?? null}
          options={[...others.filter(inUse).map((code) => ({ value: code, label: `It stays in use, for ${code} ${titleOf(code)}` })), { value: "goes", label: `It ends with ${doc.code}` }]}
        />
      ))}
      {unread.length ? (
        <p className="note">
          <b>AEGIS could not read the words of {unread.map((d) => `${d.code} ${d.title}`).join("; ")}.</b> Look there yourself for the forms of {doc.code}, before you decide.
        </p>
      ) : null}
    </div>
  );
}

/** DC-46, DC-47: Document Control starts it with one button. Everything AEGIS knows is filled in, and can be changed. */
export function StartForm({ store, user, r }: { store: Db; user: User; r: SopRequest }) {
  const w = startWith(store, user, r), paper = wantsPaper(store, r);
  const author = w.open ? people(store).find((p) => p.value === w.open!.author_id)?.label.split(",")[0] ?? "its author" : "";
  return (
    <ActionForm action={startRequestAction.bind(null, r.number)}>
      {paper ? (
        <>
          <p className="small">It was agreed with {r.record_number}. Its form QAS001-F01 is signed by hand before anything is opened, and its scan is kept here.</p>
          <p className="acts">
            <PrintForm r={r} />
          </p>
          <Signed />
        </>
      ) : null}
      {w.open ? (
        <p>
          <b>
            Issue {String(w.open.issue_no).padStart(2, "0")} of {r.code} is already on its way, with {author}.
          </b>{" "}
          This becomes one more reason for it: a document has one issue at a time.
        </p>
      ) : (
        <>
          {r.kind === "new" ? <Short name="title" label="Its title" value={w.title} required /> : null}
          <Pick name="author" label="Who writes it" hint="Whoever writes it neither reviews nor approves it." value={w.authorId} options={people(store)} required />
          {r.kind === "new" ? <Long name="forms" label="Its forms, one on each line, when it has any" hint="Each one gets its code and goes with it. More can be added while it is written." rows={2} max={2000} /> : null}
          <details className="panel" open={r.kind === "new" && !w.department}>
            <summary>Filled in for you</summary>
            {r.kind === "new" ? (
              <>
                <div className="row">
                  <Pick name="department" label="Department, which its code begins with" value={w.department || null} options={departments(store).map((d) => ({ value: d.code, label: d.name }))} required />
                  <label className="fld">
                    <span>Process owner</span>
                    <input name="owner" list="request-owners" defaultValue={w.owner} maxLength={200} required />
                    <datalist id="request-owners">
                      {jobTitles(store).map((t) => (
                        <option key={t} value={t} />
                      ))}
                    </datalist>
                  </label>
                </div>
                <Pick name="retention" label="How long it is kept" value={w.retention} options={options(RETENTION_LABELS)} required />
              </>
            ) : null}
            <Long name="line" label="Its line in the change history" hint="Printed on the paper. It can be corrected until the issue is approved." value={w.line} rows={2} max={500} required />
          </details>
        </>
      )}
      <Send>{w.open ? "Add it to that issue" : r.kind === "new" ? "Give it its code, and start" : `Open the next issue of ${r.code}`}</Send>
    </ActionForm>
  );
}

/** DC-44: what Sato has near the title that is asked for, beside the decision. */
export function NearIt({ store, user, r }: { store: Db; user: User; r: SopRequest }) {
  const near = nearTitles(r.title, visibleDocuments(store, user).filter((d) => d.type !== "Form" && d.type !== "Appendix"));
  return (
    <ul className="lines">
      {near.map((d) => (
        <li key={d.code}>
          <Link href={`/documents/${d.code}`}>
            {d.code} {d.title}
          </Link>
          <span className="t">{d.statusLabel}</span>
        </li>
      ))}
      {near.length ? null : <li>No document has a title near it.</li>}
    </ul>
  );
}
