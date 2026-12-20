"use client";

import Link from "next/link";
import { useActionState, useEffect, useLayoutEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent } from "react";
import { BLANK_LINE, continueList, EMPTY_TABLE, markLines, nextNumber, tableFromPaste } from "@/lib/sop-format";
import type { ImportState } from "@/lib/sop-import";
import type { SopText, TextSource } from "@/lib/sop-text";
import type { ActState } from "@/server/act";
import type { DraftState } from "@/server/claude-draft";
import { ClaudeDraft } from "./claude-draft";
import { asJpeg } from "./picture";

type Action = (state: ActState, form: FormData) => Promise<ActState>;
type ImportAction = (state: ImportState, form: FormData) => Promise<ImportState>;
type Row = Record<string, string>;
type ListKey = "definitions" | "abbreviations" | "responsibilities" | "procedure" | "appendices";
type Tool = "number" | "bullet" | "table" | "blank";
type Field = { name: string; label: string; long?: boolean; hint?: string; tools?: Tool[] };

const FORMAT_HINT = "The buttons write numbering, bullets and tables. By hand: a line starting with 1. is numbered, with - a bullet, with | a table row (| between the columns, the first row is the heading). A table pasted from Word or Excel stays a table.";
const FORM_HINT = "Table writes a grid to fill in, its empty rows printed tall enough to write in. Line to fill in writes a label and its space. Numbering and bullets as in an SOP.";
const ALL: Tool[] = ["number", "bullet", "table"];

/** DC-26: every kind of file the reader takes (src/lib/sop-reader.ts); an older .doc, .xls or .ppt is asked for again. */
const SOURCE_ACCEPT =
  ".docx,.pdf,.xlsx,.pptx,.txt,.md,.csv,.htm,.html,.jpg,.jpeg,.png,.webp,.gif,.heic,.heif,image/*,application/pdf," +
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet," +
  "application/vnd.openxmlformats-officedocument.presentationml.presentation,text/plain,text/csv,text/html,text/markdown";

const LISTS: Record<ListKey, { fields: Field[]; add: string; empty: Row }> = {
  definitions: { fields: [{ name: "term", label: "Term" }, { name: "meaning", label: "Meaning", long: true }], add: "Add a term", empty: { term: "", meaning: "" } },
  abbreviations: { fields: [{ name: "term", label: "Abbreviation" }, { name: "meaning", label: "Meaning" }], add: "Add an abbreviation", empty: { term: "", meaning: "" } },
  responsibilities: {
    fields: [{ name: "role", label: "Role" }, { name: "duties", label: "Responsibilities", long: true, hint: "One per line. The buttons write numbering and bullets.", tools: ["number", "bullet"] }],
    add: "Add a role",
    empty: { role: "", duties: "" },
  },
  procedure: {
    fields: [{ name: "heading", label: "Step heading" }, { name: "text", label: "What is done", long: true, hint: FORMAT_HINT, tools: ALL }],
    add: "Add a step",
    empty: { heading: "", text: "" },
  },
  appendices: {
    fields: [{ name: "title", label: "Appendix title" }, { name: "text", label: "Content", long: true, hint: FORMAT_HINT, tools: ALL }],
    add: "Add an appendix",
    empty: { title: "", text: "" },
  },
};

/** A form's parts are kept as its appendices (src/lib/sop-text.ts): each a heading and the lines to fill in. */
const FORM_PARTS = {
  fields: [{ name: "title", label: "Part heading" }, { name: "text", label: "What the form asks for", long: true, hint: FORM_HINT, tools: ["table", "blank", "number", "bullet"] as Tool[] }],
  add: "Add a part",
  empty: { title: "", text: "" },
};

/** DC-27: a policy, a manual, a report or an appendix, in its own sections. */
const SECTIONS = {
  fields: [{ name: "heading", label: "Section heading" }, { name: "text", label: "Its text", long: true, hint: FORMAT_HINT, tools: ALL }],
  add: "Add a section",
  empty: { heading: "", text: "" },
};

const noForm: Action = async (state) => state;
/** While the author types, the session is told it is in use at most this often (AC-06 ends it after 15 idle minutes). */
const PING_MS = 4 * 60_000;

type Kept = { at: number; text: SopText; refs: string };
type FormLink = { code: string; title: string; href: string | null; note: string };

/**
 * A long text with the buttons that write numbering, bullets and tables (and, in a form, lines to fill in) where the
 * cursor is. A table pasted from Word or Excel arrives with tabs between its cells: it becomes table rows. Lists work
 * as in Word: Enter in a numbered or bulleted line starts the next one, Enter in an empty one ends the list, and
 * Numbering or Bullets pressed on several selected lines marks each of them.
 */
function Formatted({ id, label, value, onChange, rows, tools, hint }: {
  id: string; label: string; value: string; onChange: (v: string) => void; rows: number; tools: Tool[]; hint?: string;
}) {
  const box = useRef<HTMLTextAreaElement>(null);
  // Where the cursor goes once a button has written into the box: set as soon as the new text is on the screen.
  const caret = useRef<[number, number] | null>(null);
  useLayoutEffect(() => {
    const c = caret.current;
    if (!c || !box.current) return;
    caret.current = null;
    box.current.focus();
    box.current.setSelectionRange(c[0], c[1]);
  });
  const insert = (what: Tool) => {
    const b = box.current;
    if (b && (what === "number" || what === "bullet") && value.slice(b.selectionStart, b.selectionEnd).replace(/\n$/, "").includes("\n")) {
      const marked = markLines(value, b.selectionStart, b.selectionEnd, what);
      onChange(marked.text);
      caret.current = [marked.from, marked.to];
      return;
    }
    const at = b ? b.selectionStart : value.length;
    const before = value.slice(0, at);
    const lead = before && !before.endsWith("\n") ? "\n" : "";
    const piece = what === "number" ? `${nextNumber(before)}. ` : what === "bullet" ? "- " : what === "blank" ? `${BLANK_LINE}\n` : `${EMPTY_TABLE}\n`;
    onChange(`${before}${lead}${piece}${value.slice(at)}`);
    // After a number or a bullet the cursor waits to type; in a new table its first heading, on a new line its label, is selected.
    const from = before.length + lead.length + (what === "table" ? 2 : what === "blank" ? 0 : piece.length);
    caret.current = [from, what === "table" ? from + "Heading".length : what === "blank" ? from + "Label".length : from];
  };
  const enter = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key !== "Enter" || e.shiftKey || e.altKey || e.ctrlKey || e.metaKey || e.nativeEvent.isComposing) return;
    const b = e.currentTarget;
    if (b.selectionStart !== b.selectionEnd) return;
    const next = continueList(b.value, b.selectionStart);
    if (!next) return;
    e.preventDefault();
    onChange(next.text);
    caret.current = [next.caret, next.caret];
  };
  const pasted = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const table = tableFromPaste(e.clipboardData.getData("text/plain"));
    if (table === null) return;
    e.preventDefault();
    const b = e.currentTarget;
    const before = value.slice(0, b.selectionStart);
    const lead = before && !before.endsWith("\n") ? "\n" : "";
    onChange(`${before}${lead}${table}\n${value.slice(b.selectionEnd)}`);
  };
  const labels: Record<Tool, string> = { number: "1. Numbering", bullet: "• Bullets", table: "Table", blank: "Line to fill in" };
  return (
    <div className="fld">
      <span id={`${id}-label`}>{label}</span>
      <div className="sop-tools" role="group" aria-label={`Write in ${label}`}>
        {tools.map((t) => (
          <button key={t} type="button" className="btn ghost small" onClick={() => insert(t)}>
            {labels[t]}
          </button>
        ))}
      </div>
      <textarea id={id} ref={box} aria-labelledby={`${id}-label`} value={value} onChange={(e) => onChange(e.target.value)} onKeyDown={enter} onPaste={pasted} rows={rows} />
      {hint ? <small>{hint}</small> : null}
    </div>
  );
}

/**
 * DC-19: the SOP template as a form; DC-25: a form of an SOP, written the same way. The text is sent whole on each
 * save; AEGIS keeps every saved version. Leaving the page with unsaved changes asks first. What is typed and not yet
 * saved is also kept in this browser, so a session that ended or a page that closed loses nothing: the page offers it
 * back when it opens again. DC-23: the text can be read from a Word file, put on the page to be checked, and saved.
 */
export function SopWriter({ kind, typeWord = kind === "SOP" ? "SOP" : "form", code, issueId, issueNo, initial, forms, history, changeSummary, save, addForm, correctLine, draftLine = null, importWord, stillWriting }: {
  kind: "SOP" | "Form" | "Document";
  /** The document's name in a sentence: "SOP", "form", "policy", "manual", "report", "appendix". */
  typeWord?: string;
  code: string;
  issueId: number;
  issueNo: string;
  initial: SopText;
  /** The SOP's forms, each with where it is written or attached. */
  forms: FormLink[];
  /** The change history AEGIS fills in, printed at the end of the SOP (QAS001, Appendix II). */
  history: { issue: string; date: string; change: string }[];
  changeSummary: string;
  save: Action;
  /** Only Document Control adds a form, and only while the SOP is a Draft. */
  addForm: Action | null;
  /** The author or Document Control corrects this issue's line while it is a Draft or In Review (DC-20). */
  correctLine: Action | null;
  /** DC-30: Claude drafts the line from what changed since the Effective issue; null when there is no Effective issue. */
  draftLine?: (() => Promise<DraftState>) | null;
  importWord: ImportAction;
  /** Says the session is in use; false once it has ended. */
  stillWriting: () => Promise<boolean>;
}) {
  // The lists every SOP needs start with a row to fill in, and a form with one part. An empty row is never saved.
  const start = (t: SopText): SopText =>
    kind === "Form"
      ? { ...t, appendices: t.appendices.length ? t.appendices : [{ title: "", text: "" }] }
      : kind === "Document"
        ? { ...t, procedure: t.procedure.length ? t.procedure : [{ heading: "", text: "" }] }
        : {
          ...t,
          responsibilities: t.responsibilities.length ? t.responsibilities : [{ role: "", duties: "" }],
          procedure: t.procedure.length ? t.procedure : [{ heading: "", text: "" }],
        };
  const [text, setText] = useState<SopText>(() => start(initial));
  const [refs, setRefs] = useState(initial.references.join("\n"));
  const [dirty, setDirty] = useState(false);
  const [kept, setKept] = useState<Kept | null>(null);
  const [ended, setEnded] = useState(false);
  const [saveState, runSave, saving] = useActionState(save, null);
  const [formState, runAddForm, adding] = useActionState(addForm ?? noForm, null);
  const [lineState, runLine, correcting] = useActionState(correctLine ?? noForm, null);
  const [readState, runRead, reading] = useActionState(importWord, null);
  const [formTitle, setFormTitle] = useState("");
  const [source, setSource] = useState<TextSource | null>(null);
  const [listed, setListed] = useState<{ code: string; title: string }[]>([]);
  const [checks, setChecks] = useState<string[]>([]);
  const [picked, setPicked] = useState("");
  const [hasFile, setHasFile] = useState(false);
  const fileBox = useRef<HTMLInputElement>(null);
  const importPanel = useRef<HTMLDetailsElement>(null);
  const busy = saving || adding || correcting || reading;
  const state = [saveState, formState, lineState, readState].filter(Boolean).sort((a, b) => b!.at - a!.at)[0] ?? null;
  const seen = useRef<Set<number>>(new Set());
  const lastPing = useRef(Date.now());
  const key = `aegis:sop-text:${issueId}`;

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

  // A save (on its own, before a form is added, or before a line is corrected) leaves nothing unsaved.
  useEffect(() => {
    for (const s of [saveState, formState, lineState]) {
      if (!s || seen.current.has(s.at)) continue;
      seen.current.add(s.at);
      if (!s.ok) continue;
      setDirty(false);
      setEnded(false);
      setSource(null);
      setChecks([]);
      window.localStorage.removeItem(key);
      if (s === formState) setFormTitle("");
    }
  }, [saveState, formState, lineState, key]);

  // DC-23: a Word file that was read puts its text on the page, unsaved, to be checked and saved.
  useEffect(() => {
    const r = readState;
    if (!r || seen.current.has(r.at)) return;
    seen.current.add(r.at);
    if (!r.ok || !r.read) {
      // The page clears the file it sent: the button waits for the next one.
      if (!fileBox.current?.files?.length) setHasFile(false);
      return;
    }
    setText(start(r.read.text));
    setRefs(r.read.text.references.join("\n"));
    setSource(r.read.file);
    setListed(r.read.forms);
    setChecks(r.read.checks ?? []);
    setDirty(true);
    setKept(null);
    if (fileBox.current) fileBox.current.value = "";
    setHasFile(false);
    setPicked("");
    // The file is on the page now: the panel closes, and the sections are what is in front of the author.
    if (importPanel.current) importPanel.current.open = false;
  }, [readState]);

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
  // Anything typed at all on the page: reading a Word file over it asks first.
  const written = Object.values(payload).some((v) =>
    typeof v === "string" ? !!v.trim() : (v as unknown[]).some((r) => (typeof r === "string" ? !!r.trim() : Object.values(r as Row).some((x) => !!x.trim()))),
  );
  const set = <K extends keyof SopText>(name: K, value: SopText[K]) => {
    setText((t) => ({ ...t, [name]: value }));
    typed();
  };
  const spec = (k: ListKey) => (kind === "Form" && k === "appendices" ? FORM_PARTS : kind === "Document" && k === "procedure" ? SECTIONS : LISTS[k]);
  const list = (k: ListKey) => text[k] as unknown as Row[];
  const setRow = (k: ListKey, i: number, name: string, value: string) => set(k, list(k).map((r, j) => (j === i ? { ...r, [name]: value } : r)) as never);
  const addRow = (k: ListKey) => set(k, [...list(k), { ...spec(k).empty }] as never);
  const removeRow = (k: ListKey, i: number) => set(k, list(k).filter((_, j) => j !== i) as never);
  const moveRow = (k: ListKey, i: number, by: -1 | 1) => {
    const rows = [...list(k)];
    const j = i + by;
    if (j < 0 || j >= rows.length) return;
    [rows[i], rows[j]] = [rows[j], rows[i]];
    set(k, rows as never);
  };

  // A section the SOP may not need is one line until it is opened: nothing to fill in, nothing to skip.
  const optional = (k: ListKey, no: string, title: string, numbered?: (i: number) => string) =>
    list(k).length ? (
      rows(k, no, title, "", numbered)
    ) : (
      <section className="sop-sec closed">
        <h2 className="sop-h">
          <span className="no">{no}</span>
          {title}
          <span className="small muted">None</span>
        </h2>
        <button type="button" className="btn ghost small" onClick={() => addRow(k)}>
          {spec(k).add}
        </button>
      </section>
    );

  const rows = (k: ListKey, no: string, title: string, intro: string, numbered?: (i: number) => string) => (
    <section className="sop-sec">
      <h2 className="sop-h">
        <span className="no">{no}</span>
        {title}
      </h2>
      {intro ? <p className="small muted">{intro}</p> : null}
      {list(k).map((row, i) => (
        <div className="sop-row" key={i}>
          <div className="sop-row-head">
            <span className="tech-label">{numbered ? numbered(i) : `${i + 1}`}</span>
            <span className="acts">
              {list(k).length > 1 ? (
                <>
                  <button type="button" className="btn ghost small" onClick={() => moveRow(k, i, -1)} disabled={i === 0} aria-label="Move up">
                    Up
                  </button>
                  <button type="button" className="btn ghost small" onClick={() => moveRow(k, i, 1)} disabled={i === list(k).length - 1} aria-label="Move down">
                    Down
                  </button>
                </>
              ) : null}
              <button type="button" className="btn ghost small" onClick={() => removeRow(k, i)}>
                Remove
              </button>
            </span>
          </div>
          <div className={spec(k).fields.some((f) => f.long) ? "sop-pair" : "row"}>
            {spec(k).fields.map((f) =>
              f.tools ? (
                <Formatted
                  key={f.name}
                  id={`${k}-${i}-${f.name}`}
                  label={f.label}
                  value={row[f.name] ?? ""}
                  onChange={(v) => setRow(k, i, f.name, v)}
                  rows={k === "procedure" || kind === "Form" ? 7 : 4}
                  tools={f.tools}
                  hint={i === 0 ? f.hint : undefined}
                />
              ) : (
                <label className="fld" key={f.name}>
                  <span>{f.label}</span>
                  {f.long ? (
                    <textarea value={row[f.name] ?? ""} onChange={(e) => setRow(k, i, f.name, e.target.value)} rows={3} />
                  ) : (
                    <input value={row[f.name] ?? ""} onChange={(e) => setRow(k, i, f.name, e.target.value)} />
                  )}
                  {f.hint && i === 0 ? <small>{f.hint}</small> : null}
                </label>
              ),
            )}
          </div>
        </div>
      ))}
      <button type="button" className="btn ghost small" onClick={() => addRow(k)}>
        {spec(k).add}
      </button>
    </section>
  );

  const word = typeWord;
  const doc = kind === "Document";

  return (
    <form
      className="f wide sop-writer"
      action={runSave}
      // Enter in a one-line box never sends the page: Save, Read the Word file and Add the form are pressed, never implied.
      onKeyDown={(e) => {
        if (e.key === "Enter" && (e.target as HTMLElement).tagName === "INPUT") e.preventDefault();
      }}
    >
      <input type="hidden" name="content" value={JSON.stringify(payload)} />
      <input type="hidden" name="importedFrom" value={source ? JSON.stringify(source) : ""} />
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

      <details ref={importPanel} className="panel sop-import">
        <summary>{kind === "SOP" ? "Start the SOP from a file" : kind === "Form" ? "Start the form from a file" : `Start the ${word} from a file`}</summary>
        <label className="fld">
          <span>The {word} as a file: Word, PDF, a scan or a photograph, Excel, PowerPoint, text or a web page</span>
          <input
            ref={fileBox}
            type="file"
            name="sourceFile"
            accept={SOURCE_ACCEPT}
            onChange={async (e) => {
              const input = e.target;
              const chosen = input.files?.[0];
              setPicked("");
              setHasFile(false);
              if (!chosen) return;
              const made = await asJpeg(chosen);
              if (typeof made === "string") {
                input.value = "";
                setPicked(made);
                return;
              }
              if (made !== chosen) {
                const list = new DataTransfer();
                list.items.add(made);
                input.files = list.files;
              }
              setHasFile(true);
            }}
          />
          <small>
            {doc
              ? `Any file (Word, a PDF, a scan or a photograph of the paper, Excel, PowerPoint) is read by Claude (Anthropic), which copies its sections in their own order, under their own headings, with their numbering and tables; AEGIS then compares the text with the file and lists what to check. `
              : kind === "SOP"
              ? "A Word file in Quality's template is read by AEGIS itself, word for word: the sections by their headings, with their numbering, bullets and tables. Any other file (a PDF, a scan or a photograph of the paper, Excel, PowerPoint, a Word file in another layout) is placed in the template's sections by Claude (Anthropic), which copies its words and tables; AEGIS then compares the text with the file and lists what to check. "
              : "A Word file is read by AEGIS itself: the form's lines, tables and boxes, as one part under the form's title. A PDF, a scan or a photograph of the form is placed by Claude (Anthropic) and listed for checking. "}
            The header, the signatures and the change history are filled in by AEGIS. Nothing is saved until you press Save.
          </small>
          {picked ? <span className="msg err" role="alert">{picked}</span> : null}
        </label>
        <button
          className="btn ghost"
          type="submit"
          formAction={runRead}
          formNoValidate
          disabled={busy || !hasFile}
          onClick={(e) => {
            if (written && !window.confirm(`The text of the file will replace what is on this page. Nothing is saved until you press Save. Go on?`)) e.preventDefault();
          }}
        >
          {reading ? "Reading the file… (a PDF or a picture takes a minute or two)" : "Read the file"}
        </button>
      </details>

      {checks.length ? (
        <div className="panel sop-checks" role="status">
          <p>
            <strong>Check before you save.</strong> Claude placed this text; compare these points with the file.
          </p>
          <ul>
            {checks.map((c) => (
              <li key={c}>{c}</li>
            ))}
          </ul>
          <button type="button" className="btn ghost" onClick={() => setChecks([])}>
            Hide this list
          </button>
        </div>
      ) : null}

      {kind === "Form" ? (
        <>
          <section className="sop-sec">
            <h2 className="sop-h">
              <span className="no">01</span>How to fill it in
              <span className="small muted">Optional, printed above the form</span>
            </h2>
            <Formatted id="sop-purpose" label="Instructions for the person who fills it in" value={text.purpose} onChange={(v) => set("purpose", v)} rows={3} tools={["number", "bullet"]} />
          </section>
          {rows("appendices", "02", "The form", "Each part has a heading and what it asks for: lines to fill in, tables, boxes. The paper prints them as the form people fill in.", (i) => `Part ${i + 1}`)}
        </>
      ) : (
        <>
          {doc ? (
            <>
              <section className="sop-sec">
                <h2 className="sop-h">
                  <span className="no">01</span>Introduction
                  <span className="small muted">Optional: any text before the first section</span>
                </h2>
                <Formatted id="sop-purpose" label="Text before the first section" value={text.purpose} onChange={(v) => set("purpose", v)} rows={3} tools={ALL} />
              </section>
              {rows("procedure", "02", "Sections", `The ${word}'s own sections, in order, each under its own heading. The paper numbers them.`, (i) => `Section ${i + 1}`)}
            </>
          ) : (
            <>
          <section className="sop-sec">
            <h2 className="sop-h">
              <span className="no">01</span>Purpose
            </h2>
            <Formatted id="sop-purpose" label="Why this SOP exists" value={text.purpose} onChange={(v) => set("purpose", v)} rows={3} tools={ALL} />
          </section>

          <section className="sop-sec">
            <h2 className="sop-h">
              <span className="no">02</span>Scope
            </h2>
            <Formatted id="sop-scope" label="What and who it applies to, and what it does not cover" value={text.scope} onChange={(v) => set("scope", v)} rows={4} tools={ALL} />
          </section>

          {optional("abbreviations", "03", "Abbreviations")}
          {optional("definitions", "04", "Definitions")}
          {rows("responsibilities", "05", "Responsibilities", "Who does what.")}
            </>
          )}

          {!doc || forms.length || addForm || listed.length ? (
          <section className="sop-sec">
            <h2 className="sop-h">
              <span className="no">{doc ? "03" : "06"}</span>Forms
            </h2>
            {forms.length ? (
              <ul className="sop-forms">
                {forms.map((f) => (
                  <li key={f.code}>
                    <span className="id">{f.code}</span> {f.title}
                    {f.href ? (
                      <>
                        {" · "}
                        <Link href={f.href}>{f.note}</Link>
                      </>
                    ) : f.note ? (
                      <span className="small muted"> · {f.note}</span>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="small muted">No forms yet.</p>
            )}
            {listed.length ? (
              <div className="note" role="status">
                <p>The file lists {listed.length === 1 ? "this form" : `these ${listed.length} forms`}. Each one is added here, so it gets its own code, then written in AEGIS or attached.</p>
                <ul className="sop-forms">
                  {listed.map((f) => (
                    <li key={`${f.code}${f.title}`}>
                      {f.code ? <span className="id">{f.code}</span> : null} {f.title}
                      {addForm ? (
                        <>
                          {" "}
                          <button type="button" className="btn ghost small" onClick={() => setFormTitle(f.title.replace(/\.$/, ""))}>
                            Use this title
                          </button>
                        </>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            {addForm ? (
              <div className="sop-add">
                <label className="fld">
                  <span>Add a form by its title</span>
                  <input name="formTitle" value={formTitle} onChange={(e) => setFormTitle(e.target.value)} />
                  <small>What is written is saved first, then the form gets its code and is linked to this {word}. Then write it in AEGIS, or attach it.</small>
                </label>
                <button className="btn ghost" type="submit" formAction={runAddForm} formNoValidate disabled={busy || formTitle.trim().length < 3}>
                  {adding ? "Adding…" : "Add the form"}
                </button>
              </div>
            ) : null}
          </section>
          ) : null}

          {doc ? null : rows("procedure", "07", "Procedure", "The steps, in order.", (i) => `7.${i + 1}`)}

          <section className="sop-sec">
            <h2 className="sop-h">
              <span className="no">{doc ? "04" : "08"}</span>References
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

          {optional("appendices", doc ? "05" : "09", "Appendices", (i) => `Appendix ${["I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X"][i] ?? i + 1}`)}

          <section className="sop-sec">
            <h2 className="sop-h">
              <span className="no">{doc ? "06" : "10"}</span>Change history
              <span className="small muted">Filled in by AEGIS: one line for each issue, at the end of the paper</span>
            </h2>
            <div className="tw">
              <table className="t">
                <colgroup>
                  <col style={{ width: "90px" }} />
                  <col style={{ width: "190px" }} />
                  <col />
                </colgroup>
                <thead>
                  <tr>
                    <th scope="col">Issue No.</th>
                    <th scope="col">Issue date</th>
                    <th scope="col">List of changes</th>
                  </tr>
                </thead>
                <tbody>
                  {history.map((h) => (
                    <tr key={h.issue}>
                      <td data-label="Issue No.">
                        <div className="id">{h.issue}</div>
                      </td>
                      <td data-label="Issue date">
                        <div>{h.date}</div>
                      </td>
                      <td data-label="List of changes">
                        <div>{h.change}</div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {correctLine ? (
              <details className="panel">
                <summary>Correct the line of issue {issueNo}</summary>
                <label className="fld">
                  <span>What this issue changes</span>
                  <textarea name="summary" defaultValue={changeSummary} maxLength={500} rows={2} />
                  <small>What is written on this page is saved first. The old wording stays in the audit trail.</small>
                </label>
                {draftLine ? <ClaudeDraft action={draftLine} label="Draft the line with Claude" intro="AEGIS compares the saved text with the Effective issue, part by part; Claude words the line from what changed, and says what the line as saved leaves out." /> : null}
                <label className="fld">
                  <span>Reason for the correction</span>
                  <input name="reason" />
                </label>
                <button className="btn ghost" type="submit" formAction={runLine} formNoValidate disabled={busy}>
                  {correcting ? "Correcting…" : "Correct the line"}
                </button>
              </details>
            ) : null}
          </section>
        </>
      )}

      <div className="sop-bar">
        <span className="acts">
          <button className="btn" type="submit" disabled={busy}>
            {saving ? "Saving…" : "Save"}
          </button>
          <Link className="btn ghost" href={`/documents/${code}`}>
            Back to {code}
          </Link>
          <span className="small muted">{dirty ? `Unsaved changes, kept in this browser until saved${source ? `. Read from ${source.file}` : ""}` : ""}</span>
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
