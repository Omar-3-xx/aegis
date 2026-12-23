import Link from "next/link";
import type { ReactNode } from "react";
import { FillFromFile } from "./fill-from-file";
import { choicesOf, PRIORITIES, type Company, type Contact, type Field, type IssueType, type ListItem, type Retirable } from "@/lib/issue-setup";
import { retireAction } from "../../app/(app)/navigator/issues/actions";
import { ActionForm } from "./client";

/** The parts the forms of the Issue Manager share (IM-01 to IM-03). Server components: no script reaches the browser from here. */

/** One choice. Choices with a group are shown under it, such as people under their department. */
export type Option = { value: string | number; label: string; group?: string };

const choice = (o: Option) => (
  <option key={o.value} value={o.value}>
    {o.label}
  </option>
);

/** The choices, under their groups in the order the groups first come. */
function Choices({ options }: { options: Option[] }) {
  if (!options.some((o) => o.group)) return <>{options.map(choice)}</>;
  const groups = [...new Set(options.map((o) => o.group ?? ""))];
  return (
    <>
      {groups.map((g) => (
        <optgroup key={g} label={g || "Other"}>
          {options.filter((o) => (o.group ?? "") === g).map(choice)}
        </optgroup>
      ))}
    </>
  );
}

export function Pick({ name, label, hint, value, options, empty, required }: {
  name: string; label: string; hint?: ReactNode; value?: string | number | null; options: Option[]; empty?: string; required?: boolean;
}) {
  return (
    <label className="fld">
      <span>{label}</span>
      <select name={name} defaultValue={value ?? ""} required={required}>
        {empty !== undefined || value === undefined || value === null ? <option value="">{empty ?? "Choose"}</option> : null}
        <Choices options={options} />
      </select>
      {hint ? <small>{hint}</small> : null}
    </label>
  );
}

export function Reason({ hint }: { hint?: string }) {
  return (
    <label className="fld">
      <span>Reason</span>
      <input name="reason" minLength={5} maxLength={500} required />
      {hint ? <small>{hint}</small> : null}
    </label>
  );
}

/** GEN-06: what a form does not need is folded, and open when a record that may hold it is corrected. */
/** The boxes nobody needs to save a record, folded away. `holds` names what is inside, so nobody has to open it to know. */
export function Optional({ open = false, holds, children }: { open?: boolean; holds?: string; children: ReactNode }) {
  return (
    <details className="panel" open={open}>
      <summary>
        More details, if you have them{holds ? <span className="muted" style={{ fontWeight: 400 }}>: {holds}</span> : null}
      </summary>
      <div style={{ display: "grid", gap: 12 }}>{children}</div>
    </details>
  );
}

/**
 * Rows of the same kind, such as the batches a report touches: the first is shown, each next one only when it is asked for.
 * No script: each is a fold inside the one before, and its link goes once it is open.
 */
export function MoreRows({ rows, add }: { rows: ReactNode[]; add: string }) {
  const [first, ...rest] = rows;
  return (
    <>
      {first}
      {rest.reduceRight<ReactNode>(
        (inner, row) => (
          <details className="add-row">
            <summary>{add}</summary>
            {row}
            {inner}
          </details>
        ),
        null,
      )}
    </>
  );
}

/** Takes an entry out of use, or brings it back, with a reason. */
export function Retire({ table, id, retired }: { table: Retirable; id: number; retired: boolean }) {
  return (
    <details className="panel">
      <summary>{retired ? "Bring back" : "Retire"}</summary>
      <ActionForm action={retireAction.bind(null, table, id, !retired)}>
        <Reason />
        <button className={retired ? "btn small" : "btn warn small"} type="submit">
          {retired ? "Bring it back" : "Take it out of use"}
        </button>
      </ActionForm>
    </details>
  );
}

/** The choices in use, and the one a record already has when it was retired since. */
export function keep(items: { id: number; title: string }[], id?: number | null, title?: string | null): Option[] {
  return [...items.map((i) => ({ value: i.id, label: i.title })), ...(id && title && !items.some((i) => i.id === id) ? [{ value: id, label: `${title} (out of use)` }] : [])];
}

/** One of the questions of an issue type, asked the way Quality set it. */
function Question({ field, value }: { field: Field; value: string }) {
  const name = `field${field.id}`;
  const must = field.needed === "raise";
  const hint = field.needed === "clear" ? "Needed before the issue is cleared." : undefined;
  if (field.kind === "yes_no" || field.kind === "choice") {
    const options = (field.kind === "yes_no" ? ["Yes", "No"] : choicesOf(field)).map((c) => ({ value: c, label: c }));
    return <Pick name={name} label={field.label} value={value} options={options} empty="Not answered" required={must} hint={hint} />;
  }
  return (
    <label className="fld">
      <span>{field.label}</span>
      {field.kind === "long" ? (
        <textarea name={name} defaultValue={value} maxLength={5000} rows={4} required={must} />
      ) : (
        <input name={name} type={field.kind === "date" ? "date" : "text"} defaultValue={value} maxLength={300} required={must} style={field.kind === "date" ? { maxWidth: 220 } : undefined} />
      )}
      {hint ? <small>{hint}</small> : null}
    </label>
  );
}

export type IssueNow = {
  subject: string; details: string; company_id: number | null; company: string | null; contact_id: number | null; contact: string | null; priority: string;
  severity_id: number | null; severity: string | null; category_id: number | null; category: string | null; product_id: number | null; product: string | null;
};

/** What every issue says, then the questions of its own type. */
export function IssueFields({ type, now, fields, values, companies, contacts, lists, children }: {
  type: IssueType; now?: IssueNow; fields: Field[]; values?: Map<number, string>; companies: Company[]; contacts: Contact[];
  lists: { severity: ListItem[]; category: ListItem[]; product: ListItem[] }; children?: ReactNode;
}) {
  const ask = (f: Field) => <Question key={f.id} field={f} value={values?.get(f.id) ?? ""} />;
  // What is needed only before an issue is cleared is for its handler, so it does not stand in the reporter's way.
  const later = (f: Field) => !now && f.needed === "clear";
  return (
    <>
      <label className="fld">
        <span>Subject</span>
        <input name="subject" defaultValue={now?.subject} minLength={3} maxLength={200} required />
      </label>
      <label className="fld">
        <span>What happened</span>
        <textarea name="details" defaultValue={now?.details} minLength={5} maxLength={5000} rows={5} required />
        <small>Facts only: what, where and when. Never write a patient&apos;s name. Somebody was unwell or hurt? <Link href="/report">Report it</Link>, not here.</small>
      </label>
      {type.company !== "no" ? (
        <div className="row">
          <Pick
            name="company"
            label="Company"
            value={now?.company_id ?? null}
            empty={type.company === "required" ? "Choose the company" : "None"}
            required={type.company === "required"}
            options={keep(companies.map((c) => ({ id: c.id, title: c.name })), now?.company_id, now?.company)}
          />
          <Pick
            name="contact"
            label="Contact"
            value={now?.contact_id ?? null}
            empty="None"
            options={keep(contacts.map((c) => ({ id: c.id, title: `${c.name}, ${c.company}` })), now?.contact_id, now?.contact)}
          />
        </div>
      ) : null}
      {fields.filter((f) => !later(f)).map(ask)}
      <Optional open={!!now}>
        {fields.filter(later).map(ask)}
        <div className="row">
          <Pick name="priority" label="Priority" value={now?.priority ?? type.priority} options={Object.entries(PRIORITIES).map(([value, label]) => ({ value, label }))} />
          <Pick name="severity" label="Severity" value={now?.severity_id ?? null} empty="Not set" options={keep(lists.severity, now?.severity_id, now?.severity)} />
        </div>
        <div className="row">
          <Pick name="category" label="Issue category" value={now?.category_id ?? null} empty="Not set" options={keep(lists.category, now?.category_id, now?.category)} />
          <Pick name="product" label="Product or asset" value={now?.product_id ?? null} empty="Not set" options={keep(lists.product, now?.product_id, now?.product)} />
        </div>
      </Optional>
      {children}
    </>
  );
}

/** What can be attached: one file, one link or one controlled document. */
export function AttachFields({ folded }: { folded?: string }) {
  const body = (
    <>
      <label className="fld">
        <span>A file</span>
        <input type="file" name="file" accept=".pdf,.docx,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg" />
        <small>PDF, Word (.docx), PNG or JPEG, up to 25 MB.</small>
      </label>
      <FillFromFile />
      <div className="row">
        <label className="fld">
          <span>Or a link</span>
          <input name="url" inputMode="url" maxLength={1000} placeholder="https://" />
        </label>
        <label className="fld">
          <span>Or a controlled document</span>
          <input name="code" maxLength={20} placeholder="QAS001" />
        </label>
      </div>
      <label className="fld">
        <span>Its title</span>
        <input name="title" maxLength={200} />
        <small>Left empty, it takes the name of the file, the site or the document.</small>
      </label>
    </>
  );
  if (!folded) return body;
  return (
    <details className="panel">
      <summary>{folded}</summary>
      <div style={{ display: "grid", gap: 12 }}>{body}</div>
    </details>
  );
}
