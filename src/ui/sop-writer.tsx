"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import type { SopText } from "@/lib/sop-text";
import type { ActState } from "@/server/act";

type Action = (state: ActState, form: FormData) => Promise<ActState>;
type Row = Record<string, string>;
type ListKey = "definitions" | "abbreviations" | "responsibilities" | "procedure" | "appendices";
type Field = { name: string; label: string; long?: boolean; hint?: string };

const LISTS: Record<ListKey, { fields: Field[]; add: string; empty: Row }> = {
  definitions: { fields: [{ name: "term", label: "Term" }, { name: "meaning", label: "Meaning", long: true }], add: "Add a term", empty: { term: "", meaning: "" } },
  abbreviations: { fields: [{ name: "term", label: "Abbreviation" }, { name: "meaning", label: "Meaning" }], add: "Add an abbreviation", empty: { term: "", meaning: "" } },
  responsibilities: {
    fields: [{ name: "role", label: "Role" }, { name: "duties", label: "Responsibilities", long: true, hint: "One per line. Start a line with - to make a list." }],
    add: "Add a role",
    empty: { role: "", duties: "" },
  },
  procedure: {
    fields: [{ name: "heading", label: "Step heading" }, { name: "text", label: "What is done", long: true, hint: "A blank line starts a new paragraph. Lines that start with - are a list; lines that start with 1. are numbered steps." }],
    add: "Add a step",
    empty: { heading: "", text: "" },
  },
  appendices: { fields: [{ name: "title", label: "Appendix title" }, { name: "text", label: "Content", long: true }], add: "Add an appendix", empty: { title: "", text: "" } },
};

/**
 * DC-19: the SOP template as a form. The text is sent whole on each save; AEGIS keeps every saved version. Leaving
 * the page with unsaved changes asks first.
 */
export function SopWriter({ initial, missingAtStart, forms, save, make }: {
  initial: SopText;
  missingAtStart: string[];
  forms: { code: string; title: string }[];
  save: Action;
  make: Action;
}) {
  const [text, setText] = useState<SopText>(initial);
  const [refs, setRefs] = useState(initial.references.join("\n"));
  const [dirty, setDirty] = useState(false);
  const [saveState, runSave, saving] = useActionState(save, null);
  const [makeState, runMake, making] = useActionState(make, null);
  const busy = saving || making;
  const state = [saveState, makeState].filter(Boolean).sort((a, b) => b!.at - a!.at)[0] ?? null;
  const lastAt = useRef(0);

  useEffect(() => {
    if (state && state.at !== lastAt.current) {
      lastAt.current = state.at;
      if (state.ok) setDirty(false);
    }
  }, [state]);

  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (dirty) e.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const payload: SopText = { ...text, references: refs.split("\n").map((r) => r.trim()).filter(Boolean) };
  const set = <K extends keyof SopText>(key: K, value: SopText[K]) => {
    setText((t) => ({ ...t, [key]: value }));
    setDirty(true);
  };
  const list = (key: ListKey) => text[key] as unknown as Row[];
  const setRow = (key: ListKey, i: number, name: string, value: string) => set(key, list(key).map((r, j) => (j === i ? { ...r, [name]: value } : r)) as never);
  const addRow = (key: ListKey) => set(key, [...list(key), { ...LISTS[key].empty }] as never);
  const removeRow = (key: ListKey, i: number) => set(key, list(key).filter((_, j) => j !== i) as never);
  const moveRow = (key: ListKey, i: number, by: -1 | 1) => {
    const rows = [...list(key)];
    const j = i + by;
    if (j < 0 || j >= rows.length) return;
    [rows[i], rows[j]] = [rows[j], rows[i]];
    set(key, rows as never);
  };

  const rows = (key: ListKey, no: string, title: string, intro: string, numbered?: (i: number) => string) => (
    <section className="sop-sec">
      <h2 className="sop-h">
        <span className="no">{no}</span>
        {title}
      </h2>
      <p className="small muted">{intro}</p>
      {list(key).map((row, i) => (
        <div className="sop-row" key={i}>
          <div className="sop-row-head">
            <span className="tech-label">{numbered ? numbered(i) : `${i + 1}`}</span>
            <span className="acts">
              <button type="button" className="btn ghost small" onClick={() => moveRow(key, i, -1)} disabled={i === 0} aria-label="Move up">
                Up
              </button>
              <button type="button" className="btn ghost small" onClick={() => moveRow(key, i, 1)} disabled={i === list(key).length - 1} aria-label="Move down">
                Down
              </button>
              <button type="button" className="btn ghost small" onClick={() => removeRow(key, i)}>
                Remove
              </button>
            </span>
          </div>
          <div className={LISTS[key].fields.some((f) => f.long) ? "sop-pair" : "row"}>
            {LISTS[key].fields.map((f) => (
              <label className="fld" key={f.name}>
                <span>{f.label}</span>
                {f.long ? (
                  <textarea value={row[f.name] ?? ""} onChange={(e) => setRow(key, i, f.name, e.target.value)} rows={key === "procedure" ? 7 : 3} />
                ) : (
                  <input value={row[f.name] ?? ""} onChange={(e) => setRow(key, i, f.name, e.target.value)} />
                )}
                {f.hint && i === 0 ? <small>{f.hint}</small> : null}
              </label>
            ))}
          </div>
        </div>
      ))}
      <button type="button" className="btn ghost small" onClick={() => addRow(key)}>
        {LISTS[key].add}
      </button>
    </section>
  );

  return (
    <form className="f wide sop-writer" action={runSave}>
      <input type="hidden" name="content" value={JSON.stringify(payload)} />
      {missingAtStart.length ? (
        <p className="note">
          <b>Still to write before the paper can be made:</b> {missingAtStart.join("; ")}.
        </p>
      ) : null}

      <section className="sop-sec">
        <h2 className="sop-h">
          <span className="no">01</span>Purpose
        </h2>
        <label className="fld">
          <span>Why this SOP exists</span>
          <textarea value={text.purpose} onChange={(e) => set("purpose", e.target.value)} rows={4} />
        </label>
      </section>

      <section className="sop-sec">
        <h2 className="sop-h">
          <span className="no">02</span>Scope
        </h2>
        <label className="fld">
          <span>What and who it applies to, and what it does not cover</span>
          <textarea value={text.scope} onChange={(e) => set("scope", e.target.value)} rows={4} />
          <small>A blank line starts a new paragraph. Lines that start with - are a list.</small>
        </label>
      </section>

      {rows("definitions", "03", "Definitions", "The terms a reader needs explained. Leave empty if there are none.")}
      {rows("abbreviations", "04", "Abbreviations", "Every abbreviation the SOP uses. Leave empty if there are none.")}
      {rows("responsibilities", "05", "Responsibilities", "Each role and what it is responsible for under this SOP.")}

      <section className="sop-sec">
        <h2 className="sop-h">
          <span className="no">06</span>Forms
        </h2>
        {forms.length ? (
          <ul className="sop-forms">
            {forms.map((f) => (
              <li key={f.code}>
                <span className="id">{f.code}</span> {f.title}
              </li>
            ))}
          </ul>
        ) : (
          <p className="small muted">This SOP has no forms yet.</p>
        )}
        <p className="small muted">Filled in by AEGIS from the forms registered under this SOP. Document Control adds a form from New document.</p>
      </section>

      {rows("procedure", "07", "Procedure", "The steps, in order. Each step is numbered 7.1, 7.2 and so on.", (i) => `7.${i + 1}`)}

      <section className="sop-sec">
        <h2 className="sop-h">
          <span className="no">08</span>References
        </h2>
        <label className="fld">
          <span>One reference per line</span>
          <textarea
            value={refs}
            onChange={(e) => {
              setRefs(e.target.value);
              setDirty(true);
            }}
            rows={4}
          />
        </label>
      </section>

      {rows("appendices", "09", "Appendices", "Material the procedure refers to. Leave empty if there is none.", (i) => `Appendix ${["I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X"][i] ?? i + 1}`)}

      <div className="sop-bar">
        <span className="acts">
          <button className="btn" type="submit" disabled={busy}>
            {saving ? "Saving…" : "Save"}
          </button>
          <button className="btn ghost" type="submit" formAction={runMake} disabled={busy}>
            {making ? "Making the PDF…" : "Save and make the PDF"}
          </button>
          <span className="small muted">{dirty ? "Unsaved changes" : "Everything is saved"}</span>
        </span>
        {state ? (
          <p className={state.ok ? "msg" : "msg err"} role={state.ok ? "status" : "alert"} key={state.at}>
            {state.message}
          </p>
        ) : null}
      </div>
    </form>
  );
}
