"use client";

import { useState } from "react";
import { typedOf } from "@/lib/time";
import type { ActState } from "@/server/act";
import { ActionForm } from "./client";

type Option = { value: string; label: string };
const CHILD = ["Form", "Appendix"];

/**
 * A new document, from as little as possible: its title, its department and the date of the signed request. AEGIS
 * fills in the rest, shown under "Filled in for you" for anyone who needs to change it. Forms are named here too.
 */
export function NewDocumentForm({ action, start, departments, parents, people, jobTitles, retentions, me, today }: {
  action: (state: ActState, form: FormData) => Promise<ActState>;
  start: { type: string; department: string; parent: string };
  departments: (Option & { owner: string; retention: string })[];
  parents: (Option & { department: string; owner: string; retention: string })[];
  people: Option[];
  jobTitles: string[];
  retentions: Option[];
  me: string;
  today: string;
}) {
  const [type, setType] = useState(start.type);
  const [department, setDepartment] = useState(start.department);
  const [parent, setParent] = useState(start.parent);
  const [owner, setOwner] = useState<string | null>(null);
  const [retention, setRetention] = useState<string | null>(null);
  const child = CHILD.includes(type);
  const from = child ? parents.find((p) => p.value === parent) : departments.find((d) => d.value === department);
  const ownerNow = owner ?? from?.owner ?? "";
  const retentionNow = retention ?? from?.retention ?? "standard";
  const word = type === "SOP" ? "SOP" : type.toLowerCase();

  return (
    <ActionForm action={action}>
      <div className="row">
        <label className="fld">
          <span>What is it?</span>
          <select name="type" value={type} onChange={(e) => setType(e.target.value)}>
            <option value="SOP">SOP</option>
            <option value="Form">Form</option>
            <option value="Policy">Policy</option>
            <option value="Manual">Manual</option>
            <option value="Report">Report</option>
            <option value="Appendix">Appendix</option>
          </select>
        </label>
        {child ? (
          <label className="fld">
            <span>Which document does it belong to?</span>
            <select name="parent" value={parent} onChange={(e) => setParent(e.target.value)} required>
              <option value="">Choose</option>
              {parents.map((p) => (
                <option key={p.value} value={p.value}>
                  {p.label}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <label className="fld">
            <span>Department</span>
            <select name="department" value={department} onChange={(e) => setDepartment(e.target.value)} required>
              <option value="">Choose</option>
              {departments.map((d) => (
                <option key={d.value} value={d.value}>
                  {d.label}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      <label className="fld">
        <span>Title</span>
        <input name="title" required minLength={3} placeholder={child ? "Supplier Questionnaire" : "Supplier Qualification"} />
      </label>
      {!child && type !== "Report" ? (
        <label className="fld">
          <span>Its forms, one per line (if it has any)</span>
          <textarea name="forms" rows={3} placeholder={"Supplier Questionnaire\nApproved Supplier List"} />
          <small>Each one gets its code and is linked to this {word}. You can add more while you write.</small>
        </label>
      ) : null}
      <div className="row">
        <label className="fld">
          <span>Request (QAS001-F01) signed on</span>
          {/* Typed, never picked from a calendar: today is filled in, and another day is typed over it (Quality, 19 December 2026). */}
          <input
            name="requested"
            defaultValue={typedOf(today)}
            placeholder="DD/MM/YYYY"
            inputMode="numeric"
            autoComplete="off"
            pattern="\d{1,2}(/|\.|-)\d{1,2}(/|\.|-)\d{4}"
            title="Day first: 19/12/2026"
            maxLength={10}
            required
          />
          <small>Today is filled in. If the paper request was signed on another day, type its date over it, day first. Never a later day.</small>
        </label>
        <label className="fld">
          <span>Process owner</span>
          <input name="owner" list="job-titles" value={ownerNow} onChange={(e) => setOwner(e.target.value)} required />
          <small>The job title that owns the process.</small>
        </label>
        <datalist id="job-titles">
          {jobTitles.map((j) => (
            <option key={j} value={j} />
          ))}
        </datalist>
      </div>
      <details className="panel">
        <summary>Filled in for you</summary>
        <div className="row">
          <label className="fld">
            <span>Author</span>
            <select name="author" defaultValue={me} required>
              {people.map((p) => (
                <option key={p.value} value={p.value}>
                  {p.label}
                </option>
              ))}
            </select>
            <small>The author can neither review nor approve it.</small>
          </label>
          <label className="fld">
            <span>Line in the change history</span>
            <input name="summary" placeholder="First issue." maxLength={500} />
          </label>
        </div>
        <label className="fld">
          <span>How long it is kept</span>
          <select name="retention" value={retentionNow} onChange={(e) => setRetention(e.target.value)}>
            {retentions.map((r) => (
              <option key={r.value} value={r.value}>
                {r.label}
              </option>
            ))}
          </select>
        </label>
      </details>
      <button className="btn" type="submit">
        {type === "SOP" ? "Start writing" : `Create the ${word}`}
      </button>
    </ActionForm>
  );
}
