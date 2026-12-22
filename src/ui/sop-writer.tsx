"use client";

import Link from "next/link";
import { useActionState, useEffect, useLayoutEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent } from "react";
import { BLANK_LINE, continueList, EMPTY_TABLE, markLines, nextNumber, tableFromPaste } from "@/lib/sop-format";
import type { ImportState } from "@/lib/sop-import";
import type { Appendix, FileSource, SopText } from "@/lib/sop-text";
import type { ActState } from "@/server/act";
import { asJpeg } from "./picture";

type Action = (state: ActState, form: FormData) => Promise<ActState>;
type ImportAction = (state: ImportState, form: FormData) => Promise<ImportState>;
type Tool = "number" | "bullet" | "table" | "blank";

const FORM_HINT = "Table writes a grid to fill in, its empty rows printed tall enough to write in. Line to fill in writes a label and its space. Numbering writes 1. at the start of a line, and Bullets writes -.";

/** DC-26: every kind of file the reader takes (src/lib/sop-reader.ts); an older .doc, .xls or .ppt is asked for again. */
const SOURCE_ACCEPT =
  ".docx,.pdf,.xlsx,.pptx,.txt,.md,.csv,.htm,.html,.jpg,.jpeg,.png,.webp,.gif,.heic,.heif,image/*,application/pdf," +
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet," +
  "application/vnd.openxmlformats-officedocument.presentationml.presentation,text/plain,text/csv,text/html,text/markdown";

/** While the author types, the session is told it is in use at most this often (AC-06 ends it after 15 idle minutes). */
const PING_MS = 4 * 60_000;
/** A form's parts are kept as its appendices (src/lib/sop-text.ts): each a heading and the lines to fill in. */
const NO_PART: Appendix = { title: "", text: "" };
const start = (t: SopText): SopText => ({ ...t, appendices: t.appendices.length ? t.appendices : [NO_PART] });

type Kept = { at: number; text: SopText };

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
 * DC-25: a form of an SOP, written in its parts as people will fill it in. (An SOP and every other document is written on
 * its own pages: writing/writing-page.tsx.) The text is sent whole on each save; AEGIS keeps every saved version. Leaving
 * the page with unsaved changes asks first. What is typed and not yet saved is also kept in this browser, so a session that
 * ended or a page that closed loses nothing: the page offers it back when it opens again. DC-23: the form can be read from
 * a file, put on the page to be checked, and saved.
 */
export function SopWriter({ code, issueId, initial, save, importWord, stillWriting }: {
  code: string;
  issueId: number;
  initial: SopText;
  save: Action;
  importWord: ImportAction;
  /** Says the session is in use; false once it has ended. */
  stillWriting: () => Promise<boolean>;
}) {
  const [text, setText] = useState<SopText>(() => start(initial));
  const [dirty, setDirty] = useState(false);
  const [kept, setKept] = useState<Kept | null>(null);
  const [ended, setEnded] = useState(false);
  const [saveState, runSave, saving] = useActionState(save, null);
  const [readState, runRead, reading] = useActionState(importWord, null);
  const [source, setSource] = useState<FileSource | null>(null);
  const [checks, setChecks] = useState<string[]>([]);
  const [picked, setPicked] = useState("");
  const [hasFile, setHasFile] = useState(false);
  const fileBox = useRef<HTMLInputElement>(null);
  const importPanel = useRef<HTMLDetailsElement>(null);
  const busy = saving || reading;
  const state = [saveState, readState].filter(Boolean).sort((a, b) => b!.at - a!.at)[0] ?? null;
  const seen = useRef<Set<number>>(new Set());
  const lastPing = useRef(Date.now());
  const key = `aegis:sop-text:${issueId}`;

  // Unsaved writing kept in this browser from an earlier visit is offered back, unless it is what was saved.
  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(key);
      if (!raw) return;
      const k = JSON.parse(raw) as Kept;
      if (JSON.stringify(k.text) === JSON.stringify(start(initial))) window.localStorage.removeItem(key);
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
        window.localStorage.setItem(key, JSON.stringify({ at: Date.now(), text } satisfies Kept));
      } catch {
        // A full or blocked store keeps nothing; the page still asks before it is left.
      }
    }, 800);
    return () => window.clearTimeout(t);
  }, [dirty, text, key]);

  // A save leaves nothing unsaved.
  useEffect(() => {
    if (!saveState || seen.current.has(saveState.at)) return;
    seen.current.add(saveState.at);
    if (!saveState.ok) return;
    setDirty(false);
    setEnded(false);
    setSource(null);
    setChecks([]);
    window.localStorage.removeItem(key);
  }, [saveState, key]);

  // DC-23: a file that was read puts its text on the page, unsaved, to be checked and saved.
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
    setSource(r.read.file);
    setChecks(r.read.checks ?? []);
    setDirty(true);
    setKept(null);
    if (fileBox.current) fileBox.current.value = "";
    setHasFile(false);
    setPicked("");
    // The file is on the page now: the panel closes, and the parts are what is in front of the author.
    if (importPanel.current) importPanel.current.open = false;
  }, [readState]);

  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (dirty) e.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const change = (next: Partial<SopText>) => {
    setText((t) => ({ ...t, ...next }));
    setDirty(true);
    // AC-06: typing is activity, so the session is told it is in use while the author types.
    if (Date.now() - lastPing.current < PING_MS) return;
    lastPing.current = Date.now();
    stillWriting().then((on) => setEnded(!on), () => undefined);
  };
  const parts = text.appendices;
  // Anything typed at all on the page: reading a file over it asks first.
  const written = !!text.purpose.trim() || parts.some((p) => p.title.trim() || p.text.trim());
  const setPart = (i: number, next: Partial<Appendix>) => change({ appendices: parts.map((p, j) => (j === i ? { ...p, ...next } : p)) });
  const movePart = (i: number, by: -1 | 1) => {
    const next = [...parts], j = i + by;
    [next[i], next[j]] = [next[j], next[i]];
    change({ appendices: next });
  };

  return (
    <form
      className="f wide sop-writer"
      action={runSave}
      // Enter in a one-line box never sends the page: Save and Read the file are pressed, never implied.
      onKeyDown={(e) => {
        if (e.key === "Enter" && (e.target as HTMLElement).tagName === "INPUT") e.preventDefault();
      }}
    >
      <input type="hidden" name="content" value={JSON.stringify(text)} />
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
                setText(start(kept.text));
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
        <summary>Start the form from a file</summary>
        <label className="fld">
          <span>The form as a file: Word, PDF, a scan or a photograph, Excel, PowerPoint, text or a web page</span>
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
            A Word file is read by AEGIS itself: the form&rsquo;s lines, tables and boxes, as one part under the form&rsquo;s title. A PDF, a scan or a photograph of the form is placed by Claude (Anthropic) and listed for checking. The header, the signatures and the change history are filled in by AEGIS. Nothing is saved until you press Save.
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
            if (written && !window.confirm("The text of the file will replace what is on this page. Nothing is saved until you press Save. Go on?")) e.preventDefault();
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

      <section className="sop-sec">
        <h2 className="sop-h">
          <span className="no">01</span>How to fill it in
          <span className="small muted">Optional, printed above the form</span>
        </h2>
        <Formatted id="sop-purpose" label="Instructions for the person who fills it in" value={text.purpose} onChange={(purpose) => change({ purpose })} rows={3} tools={["number", "bullet"]} />
      </section>

      <section className="sop-sec">
        <h2 className="sop-h">
          <span className="no">02</span>The form
        </h2>
        <p className="small muted">Each part has a heading and what it asks for: lines to fill in, tables, boxes. The paper prints them as the form people fill in.</p>
        {parts.map((part, i) => (
          <div className="sop-row" key={i}>
            <div className="sop-row-head">
              <span className="tech-label">Part {i + 1}</span>
              <span className="acts">
                {parts.length > 1 ? (
                  <>
                    <button type="button" className="btn ghost small" onClick={() => movePart(i, -1)} disabled={i === 0} aria-label="Move up">
                      Up
                    </button>
                    <button type="button" className="btn ghost small" onClick={() => movePart(i, 1)} disabled={i === parts.length - 1} aria-label="Move down">
                      Down
                    </button>
                  </>
                ) : null}
                <button type="button" className="btn ghost small" onClick={() => change({ appendices: parts.filter((_, j) => j !== i) })}>
                  Remove
                </button>
              </span>
            </div>
            <div className="sop-pair">
              <label className="fld">
                <span>Part heading</span>
                <input value={part.title} onChange={(e) => setPart(i, { title: e.target.value })} />
              </label>
              <Formatted
                id={`appendices-${i}-text`} label="What the form asks for" value={part.text} onChange={(v) => setPart(i, { text: v })} rows={7}
                tools={["table", "blank", "number", "bullet"]} hint={i === 0 ? FORM_HINT : undefined}
              />
            </div>
          </div>
        ))}
        <button type="button" className="btn ghost small" onClick={() => change({ appendices: [...parts, { ...NO_PART }] })}>
          Add a part
        </button>
      </section>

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
