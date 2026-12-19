"use client";

import Link from "next/link";
import { useActionState, useEffect, useLayoutEffect, useRef, useState, type ClipboardEvent } from "react";
import { EMPTY_TABLE, nextNumber, tableFromPaste } from "@/lib/sop-format";
import type { SopText } from "@/lib/sop-text";
import type { ActState } from "@/server/act";

type Action = (state: ActState, form: FormData) => Promise<ActState>;
type Row = Record<string, string>;
type ListKey = "definitions" | "abbreviations" | "responsibilities" | "procedure" | "appendices";
type Field = { name: string; label: string; long?: boolean; hint?: string; formatted?: boolean };

const FORMAT_HINT = "A line starting with 1. is a numbered step, with - a bullet, with | a table row (| between the columns, the first row is the heading). A table pasted from Word or Excel becomes table rows.";

const LISTS: Record<ListKey, { fields: Field[]; add: string; empty: Row }> = {
  definitions: { fields: [{ name: "term", label: "Term" }, { name: "meaning", label: "Meaning", long: true }], add: "Add a term", empty: { term: "", meaning: "" } },
  abbreviations: { fields: [{ name: "term", label: "Abbreviation" }, { name: "meaning", label: "Meaning" }], add: "Add an abbreviation", empty: { term: "", meaning: "" } },
  responsibilities: {
    fields: [{ name: "role", label: "Role" }, { name: "duties", label: "Responsibilities", long: true, hint: "One per line, each starting with -" }],
    add: "Add a role",
    empty: { role: "", duties: "" },
  },
  procedure: {
    fields: [{ name: "heading", label: "Step heading" }, { name: "text", label: "What is done", long: true, hint: FORMAT_HINT, formatted: true }],
    add: "Add a step",
    empty: { heading: "", text: "" },
  },
  appendices: {
    fields: [{ name: "title", label: "Appendix title" }, { name: "text", label: "Content", long: true, hint: FORMAT_HINT, formatted: true }],
    add: "Add an appendix",
    empty: { title: "", text: "" },
  },
};

const noForm: Action = async (state) => state;
/** While the author types, the session is told it is in use at most this often (AC-06 ends it after 15 idle minutes). */
const PING_MS = 4 * 60_000;

type Kept = { at: number; text: SopText; refs: string };

/**
 * DC-19: the SOP template as a form. The text is sent whole on each save; AEGIS keeps every saved version. Leaving
 * the page with unsaved changes asks first. What is typed and not yet saved is also kept in this browser, so a
 * session that ended or a page that closed loses nothing: the page offers it back when it opens again.
 */
export function SopWriter({ code, issueId, initial, forms, save, addForm, stillWriting }: {
  code: string;
  issueId: number;
  initial: SopText;
  forms: { code: string; title: string }[];
  save: Action;
  /** Only Document Control adds a form, and only while the SOP is a Draft. */
  addForm: Action | null;
  /** Says the session is in use; false once it has ended. */
  stillWriting: () => Promise<boolean>;
}) {
  // The two lists every SOP needs start with a row to fill in. An empty row is never saved.
  const start = (t: SopText): SopText => ({
    ...t,
    responsibilities: t.responsibilities.length ? t.responsibilities : [{ role: "", duties: "" }],
    procedure: t.procedure.length ? t.procedure : [{ heading: "", text: "" }],
  });
  const [text, setText] = useState<SopText>(() => start(initial));
  const [refs, setRefs] = useState(initial.references.join("\n"));
  const [dirty, setDirty] = useState(false);
  const [kept, setKept] = useState<Kept | null>(null);
  const [ended, setEnded] = useState(false);
  const [saveState, runSave, saving] = useActionState(save, null);
  const [formState, runAddForm, adding] = useActionState(addForm ?? noForm, null);
  const [formTitle, setFormTitle] = useState("");
  const busy = saving || adding;
  const state = [saveState, formState].filter(Boolean).sort((a, b) => b!.at - a!.at)[0] ?? null;
  const lastAt = useRef(0);
  const lastPing = useRef(Date.now());
  const key = `aegis:sop-text:${issueId}`;
  // Where the cursor goes once a button has written into a box: set as soon as the new text is on the screen.
  const caret = useRef<{ id: string; from: number; to: number } | null>(null);
  useLayoutEffect(() => {
    const c = caret.current;
    if (!c) return;
    caret.current = null;
    const box = document.getElementById(c.id) as HTMLTextAreaElement | null;
    box?.focus();
    box?.setSelectionRange(c.from, c.to);
  });

  // Unsaved writing kept in this browser from an earlier visit is offered back, unless it is what was saved.
  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(key);
      if (!raw) return;
      const k = JSON.parse(raw) as Kept;
      const same = JSON.stringify(k.text) === JSON.stringify(start(initial)) && k.refs === initial.references.join("\n");
      if (same) window.localStorage.removeItem(key);
      else setKept(k);
    } catch {
      window.localStorage.removeItem(key);
    }
    // Read once, when the page opens.
  }, []);

  // Every change not yet saved is kept in this browser a moment after it is typed.
  useEffect(() => {
    if (!dirty) return;
    const t = window.setTimeout(() => {
      try {
        window.localStorage.setItem(key, JSON.stringify({ at: Date.now(), text, refs } satisfies Kept));
      } catch {
        // A full or blocked store keeps nothing; the page still asks before it is left.
      }
    }, 800);
    return () => window.clearTimeout(t);
  }, [dirty, text, refs, key]);

  useEffect(() => {
    if (state && state.at !== lastAt.current) {
      lastAt.current = state.at;
      if (state.ok) {
        setDirty(false);
        setEnded(false);
        window.localStorage.removeItem(key);
      }
      if (state.ok && state === formState) setFormTitle("");
    }
  }, [state, formState, key]);

  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (dirty) e.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  // AC-06: typing is activity, so the session is told it is in use while the author types.
  const typed = () => {
    setDirty(true);
    if (Date.now() - lastPing.current < PING_MS) return;
    lastPing.current = Date.now();
    stillWriting().then((on) => setEnded(!on), () => undefined);
  };

  const payload: SopText = { ...text, references: refs.split("\n").map((r) => r.trim()).filter(Boolean) };
  const set = <K extends keyof SopText>(key: K, value: SopText[K]) => {
    setText((t) => ({ ...t, [key]: value }));
    typed();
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

  /** Writes a numbered step, a bullet or a table on a line of its own where the cursor is. */
  const insert = (key: ListKey, i: number, name: string, what: "number" | "bullet" | "table") => {
    const box = document.getElementById(`${key}-${i}-${name}`) as HTMLTextAreaElement | null;
    const value = list(key)[i][name] ?? "";
    const at = box ? box.selectionStart : value.length;
    const before = value.slice(0, at);
    const after = value.slice(at);
    const lead = before && !before.endsWith("\n") ? "\n" : "";
    const piece = what === "number" ? `${nextNumber(before)}. ` : what === "bullet" ? "- " : `${EMPTY_TABLE}\n`;
    const next = `${before}${lead}${piece}${after}`;
    setRow(key, i, name, next);
    // The cursor waits after a number or a bullet; in a new table, its first heading is selected, ready to be typed over.
    const from = before.length + lead.length + (what === "table" ? 2 : piece.length);
    caret.current = { id: `${key}-${i}-${name}`, from, to: what === "table" ? from + "Heading".length : from };
  };

  /** A table pasted from Word or Excel arrives with tabs between its cells: it becomes table rows. */
  const pasted = (key: ListKey, i: number, name: string) => (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const rows = tableFromPaste(e.clipboardData.getData("text/plain"));
    if (rows === null) return;
    e.preventDefault();
    const box = e.currentTarget;
    const value = list(key)[i][name] ?? "";
    const before = value.slice(0, box.selectionStart);
    const lead = before && !before.endsWith("\n") ? "\n" : "";
    setRow(key, i, name, `${before}${lead}${rows}\n${value.slice(box.selectionEnd)}`);
  };

  // A section the SOP may not need is one line until it is opened: nothing to fill in, nothing to skip.
  const optional = (key: ListKey, no: string, title: string, numbered?: (i: number) => string) =>
    list(key).length ? (
      rows(key, no, title, "", numbered)
    ) : (
      <section className="sop-sec closed">
        <h2 className="sop-h">
          <span className="no">{no}</span>
          {title}
          <span className="small muted">None</span>
        </h2>
        <button type="button" className="btn ghost small" onClick={() => addRow(key)}>
          {LISTS[key].add}
        </button>
      </section>
    );

  const rows = (key: ListKey, no: string, title: string, intro: string, numbered?: (i: number) => string) => (
    <section className="sop-sec">
      <h2 className="sop-h">
        <span className="no">{no}</span>
        {title}
      </h2>
      {intro ? <p className="small muted">{intro}</p> : null}
      {list(key).map((row, i) => (
        <div className="sop-row" key={i}>
          <div className="sop-row-head">
            <span className="tech-label">{numbered ? numbered(i) : `${i + 1}`}</span>
            <span className="acts">
              {list(key).length > 1 ? (
                <>
                  <button type="button" className="btn ghost small" onClick={() => moveRow(key, i, -1)} disabled={i === 0} aria-label="Move up">
                    Up
                  </button>
                  <button type="button" className="btn ghost small" onClick={() => moveRow(key, i, 1)} disabled={i === list(key).length - 1} aria-label="Move down">
                    Down
                  </button>
                </>
              ) : null}
              <button type="button" className="btn ghost small" onClick={() => removeRow(key, i)}>
                Remove
              </button>
            </span>
          </div>
          <div className={LISTS[key].fields.some((f) => f.long) ? "sop-pair" : "row"}>
            {LISTS[key].fields.map((f) =>
              f.formatted ? (
                // A field that takes steps, bullets and tables carries the buttons that write them, above its box.
                <div className="fld" key={f.name}>
                  <span id={`${key}-${i}-${f.name}-label`}>{f.label}</span>
                  <div className="sop-tools" role="group" aria-label={`Write in ${f.label}`}>
                    <button type="button" className="btn ghost small" onClick={() => insert(key, i, f.name, "number")}>
                      1. Numbered step
                    </button>
                    <button type="button" className="btn ghost small" onClick={() => insert(key, i, f.name, "bullet")}>
                      – Bullet
                    </button>
                    <button type="button" className="btn ghost small" onClick={() => insert(key, i, f.name, "table")}>
                      Table
                    </button>
                  </div>
                  <textarea
                    id={`${key}-${i}-${f.name}`}
                    aria-labelledby={`${key}-${i}-${f.name}-label`}
                    value={row[f.name] ?? ""}
                    onChange={(e) => setRow(key, i, f.name, e.target.value)}
                    onPaste={pasted(key, i, f.name)}
                    rows={key === "procedure" ? 7 : 4}
                  />
                  {f.hint && i === 0 ? <small>{f.hint}</small> : null}
                </div>
              ) : (
                <label className="fld" key={f.name}>
                  <span>{f.label}</span>
                  {f.long ? (
                    <textarea value={row[f.name] ?? ""} onChange={(e) => setRow(key, i, f.name, e.target.value)} rows={3} />
                  ) : (
                    <input value={row[f.name] ?? ""} onChange={(e) => setRow(key, i, f.name, e.target.value)} />
                  )}
                  {f.hint && i === 0 ? <small>{f.hint}</small> : null}
                </label>
              ),
            )}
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
      {kept ? (
        <div className="note sop-kept" role="status">
          <p>
            Writing that was not saved was kept in this browser on{" "}
            {new Date(kept.at).toLocaleString("en-GB", { timeZone: "Africa/Cairo", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })} Cairo time.
          </p>
          <span className="acts">
            <button
              type="button"
              className="btn"
              onClick={() => {
                setText(kept.text);
                setRefs(kept.refs);
                setKept(null);
                setDirty(true);
              }}
            >
              Put it back
            </button>
            <button
              type="button"
              className="btn ghost"
              onClick={() => {
                window.localStorage.removeItem(key);
                setKept(null);
              }}
            >
              Leave it out
            </button>
          </span>
        </div>
      ) : null}
      <section className="sop-sec">
        <h2 className="sop-h">
          <span className="no">01</span>Purpose
        </h2>
        <label className="fld">
          <span>Why this SOP exists</span>
          <textarea value={text.purpose} onChange={(e) => set("purpose", e.target.value)} rows={3} />
        </label>
      </section>

      <section className="sop-sec">
        <h2 className="sop-h">
          <span className="no">02</span>Scope
        </h2>
        <label className="fld">
          <span>What and who it applies to, and what it does not cover</span>
          <textarea value={text.scope} onChange={(e) => set("scope", e.target.value)} rows={4} />
        </label>
      </section>

      {optional("abbreviations", "03", "Abbreviations")}
      {optional("definitions", "04", "Definitions")}
      {rows("responsibilities", "05", "Responsibilities", "Who does what.")}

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
          <p className="small muted">No forms yet.</p>
        )}
        {addForm ? (
          <div className="sop-add">
            <label className="fld">
              <span>Add a form by its title</span>
              <input
                name="formTitle"
                value={formTitle}
                onChange={(e) => setFormTitle(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") e.preventDefault(); // Enter here would save the page, not add the form
                }}
              />
              <small>What is written is saved first, then the form gets its code and is linked to this SOP.</small>
            </label>
            <button className="btn ghost" type="submit" formAction={runAddForm} disabled={busy || formTitle.trim().length < 3}>
              {adding ? "Adding…" : "Add the form"}
            </button>
          </div>
        ) : null}
      </section>

      {rows("procedure", "07", "Procedure", "The steps, in order.", (i) => `7.${i + 1}`)}

      <section className="sop-sec">
        <h2 className="sop-h">
          <span className="no">08</span>References
        </h2>
        <label className="fld">
          <span>One per line (leave empty if there are none)</span>
          <textarea
            value={refs}
            onChange={(e) => {
              setRefs(e.target.value);
              typed();
            }}
            rows={2}
          />
        </label>
      </section>

      {optional("appendices", "09", "Appendices", (i) => `Appendix ${["I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X"][i] ?? i + 1}`)}

      <div className="sop-bar">
        <span className="acts">
          {/* Save comes first in the page, so Enter in a one-line field saves and stays here. */}
          <button className="btn" type="submit" disabled={busy}>
            {saving ? "Saving…" : "Save"}
          </button>
          <Link className="btn ghost" href={`/documents/${code}`}>
            Back to {code}
          </Link>
          <span className="small muted">{dirty ? "Unsaved changes, kept in this browser until saved" : ""}</span>
        </span>
        {ended ? (
          <p className="msg err" role="alert">
            Your session has ended. What you wrote is kept in this browser: sign in again, open this page, and press Put it back.
          </p>
        ) : null}
        {state ? (
          <p className={state.ok ? "msg" : "msg err"} role={state.ok ? "status" : "alert"} key={state.at}>
            {state.message}
          </p>
        ) : null}
      </div>
    </form>
  );
}
