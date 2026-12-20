"use client";

import { useRef, useState } from "react";
import type { FieldKind, FieldSpec } from "@/lib/form-reader";
import { fillFromFileAction, type FillState } from "@/server/fill-from-file";
import { PICTURES_ONLY } from "@/lib/law-151";
import { asJpeg } from "./picture";

/** Never filled from a file: what only the person may give (a password, their reason) and what is not a field. */
const NEVER = new Set(["password", "reason", "url", "code"]);
const SKIP_TYPES = new Set(["hidden", "file", "password", "submit", "button", "reset", "image", "range", "color"]);

type Control = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
type Found = { spec: FieldSpec; controls: Control[]; values?: Map<string, string[]> };

const words = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim();

/** The label a person sees for a field: its own label's heading, or its aria-label, or its placeholder. */
function labelOf(c: Control): string {
  const label = c.closest("label");
  const heading = label?.querySelector(":scope > span");
  return words(heading && !label?.classList.contains("check") ? heading.textContent : "") || words(c.getAttribute("aria-label")) || words(c.getAttribute("placeholder")) || words(c.name.replace(/[A-Z]/g, (x) => ` ${x.toLowerCase()}`));
}

/** The text beside a tick box, which is how a person tells the boxes apart. */
const tickLabel = (c: HTMLInputElement) => words(c.closest("label")?.textContent) || c.value;

/** The fields of the form around the file box, each as a person sees it, less those it is told to leave. */
function fieldsOf(form: HTMLFormElement, groups: Record<string, string>, skip: string[] = []): Found[] {
  const byName = new Map<string, Control[]>();
  for (const el of Array.from(form.elements)) {
    if (!(el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement)) continue;
    if (!el.name || el.name.startsWith("$") || NEVER.has(el.name) || skip.includes(el.name) || el.dataset.noFill !== undefined) continue;
    if (el instanceof HTMLInputElement && SKIP_TYPES.has(el.type)) continue;
    if (el.closest("[data-no-fill]")) continue;
    byName.set(el.name, [...(byName.get(el.name) ?? []), el]);
  }
  const out: Found[] = [];
  for (const [name, controls] of byName) {
    const first = controls[0];
    let kind: FieldKind;
    let options: string[] | undefined;
    let values: Map<string, string[]> | undefined;
    if (first instanceof HTMLInputElement && (first.type === "checkbox" || first.type === "radio")) {
      // A single tick box is a statement the person makes ("I confirm …"): never ticked from a file.
      if (first.type === "checkbox" && controls.length < 2) continue;
      values = new Map();
      for (const c of controls as HTMLInputElement[]) {
        const l = tickLabel(c);
        values.set(l, [...(values.get(l) ?? []), c.value]);
      }
      options = [...values.keys()];
      kind = first.type === "checkbox" ? "choices" : "choice";
    } else if (first instanceof HTMLSelectElement) {
      values = new Map();
      for (const o of Array.from(first.options)) if (o.value) values.set(words(o.textContent), [...(values.get(words(o.textContent)) ?? []), o.value]);
      options = [...values.keys()];
      if (!options.length) continue;
      kind = "choice";
    } else if (first instanceof HTMLTextAreaElement) kind = "long";
    else kind = first.type === "date" ? "date" : first.type === "number" ? "number" : "text";
    const label = groups[name] ?? (kind === "choices" || (kind === "choice" && first instanceof HTMLInputElement) ? words(name) : labelOf(first));
    out.push({ spec: { name, label, kind, ...(options ? { options } : {}) }, controls, values });
  }
  return out;
}

/** Sets a value the way typing would, so the screen sees the change. */
function put(c: Control, value: string) {
  const proto = c instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : c instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value")?.set?.call(c, value);
  c.dispatchEvent(new Event("input", { bubbles: true }));
  c.dispatchEvent(new Event("change", { bubbles: true }));
}

function tick(c: HTMLInputElement) {
  if (c.checked) return;
  c.click();
  // A tick box folded away is opened, so the person sees what was ticked.
  for (let d = c.closest("details"); d; d = d.parentElement?.closest("details") ?? null) d.open = true;
}

/** Marks a field filled from the file until the person changes it. */
function mark(c: Control) {
  const target = c instanceof HTMLInputElement && (c.type === "checkbox" || c.type === "radio") ? (c.closest("label") ?? c) : c;
  target.setAttribute("data-filled", "file");
  c.addEventListener("input", () => target.removeAttribute("data-filled"), { once: true });
}

/** Fills only what is empty: a field the person already wrote in is never written over, a tick never taken away. */
function fill(found: Found[], values: Record<string, string | string[]>): string[] {
  const done: string[] = [];
  for (const f of found) {
    const v = values[f.spec.name];
    if (v === undefined) continue;
    const first = f.controls[0];
    if (f.spec.kind === "choices" || (f.spec.kind === "choice" && first instanceof HTMLInputElement)) {
      const picked = (Array.isArray(v) ? v : [v]).flatMap((l) => f.values?.get(l) ?? []);
      const boxes = (f.controls as HTMLInputElement[]).filter((c) => picked.includes(c.value) && !c.checked);
      if (f.spec.kind === "choice" && f.controls.some((c) => (c as HTMLInputElement).checked)) continue;
      boxes.forEach((c) => (tick(c), mark(c)));
      if (boxes.length) done.push(f.spec.label);
      continue;
    }
    if (typeof v !== "string" || first.value.trim()) continue;
    const value = first instanceof HTMLSelectElement ? f.values?.get(v)?.[0] : v;
    if (value === undefined) continue;
    put(first, value);
    mark(first);
    done.push(f.spec.label);
  }
  return done;
}

/**
 * GEN-07: "Fill this form from the file". Beside a file box: reads the chosen file with Claude and fills the empty
 * fields of the form it sits in, in the file's own words. Nothing is saved: the person checks each filled field (they
 * are marked until changed) and saves the form as always. `groups` names a list of tick boxes ("Who attended").
 * GEN-08: `skip` names the fields never filled from a file (a person, a number AEGIS gives, personal data), and
 * `pictures` reads only a photograph. Once it has filled a field, the form carries `filledFromFile`, so the record it
 * makes can say that Claude filled it.
 */
export function FillFromFile({ input = "file", groups = {}, skip = [], pictures = false }: { input?: string; groups?: Record<string, string>; skip?: string[]; pictures?: boolean }) {
  const here = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<FillState>(null);
  const [filled, setFilled] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [shown, setShown] = useState(true);

  async function read() {
    const form = here.current?.closest("form");
    const box = form?.elements.namedItem(input);
    const chosen = box instanceof HTMLInputElement ? box.files?.[0] : undefined;
    if (!form || !chosen) {
      setState({ ok: false, message: "Choose the file first.", at: Date.now() });
      return;
    }
    if (pictures && !chosen.type.startsWith("image/") && !/\.(png|jpe?g|heic|heif|webp)$/i.test(chosen.name)) {
      setState({ ok: false, message: PICTURES_ONLY, at: Date.now() });
      return;
    }
    const found = fieldsOf(form, groups, skip);
    if (!found.length) {
      setState({ ok: false, message: "This form has no fields to fill.", at: Date.now() });
      return;
    }
    setBusy(true);
    setShown(true);
    try {
      // The file read is a copy: a large photograph is made smaller to be read, and the form keeps the original.
      const made = await asJpeg(chosen);
      if (typeof made === "string") {
        setState({ ok: false, message: made, at: Date.now() });
        return;
      }
      const data = new FormData();
      data.set("file", made);
      data.set("fields", JSON.stringify(found.map((f) => f.spec)));
      if (pictures) data.set("only", "picture");
      const answer = await fillFromFileAction(null, data);
      if (answer?.ok) setFilled(fill(found, answer.values));
      setState(answer);
    } catch {
      setState({ ok: false, message: "The file could not be read just now. Check the connection and read it again.", at: Date.now() });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div ref={here} className="fill-file">
      {state?.ok && filled.length ? <input type="hidden" name="filledFromFile" value={state.file} /> : null}
      <button type="button" className="btn ghost small" onClick={read} disabled={busy} aria-busy={busy}>
        {busy ? "Reading the file…" : "Fill this form from the file"}
      </button>
      {!busy && !state ? <small>Claude copies into the empty fields what the file says for each. Nothing is saved until you press the form&apos;s own button.</small> : null}
      {state && shown ? (
        state.ok ? (
          <div className="fill-said" role="status" key={state.at}>
            <p>
              {filled.length
                ? <>Filled from {state.file}: {filled.join(", ")}. Each is marked until you change it. Check each against the file, then save.</>
                : <>Claude read {state.file}, but every field it found something for already had your own words, so nothing was changed.</>}
            </p>
            {state.checks.length ? (
              <ul>
                {state.checks.map((c) => (
                  <li key={c}>{c}</li>
                ))}
              </ul>
            ) : null}
            <button type="button" className="btn ghost small" onClick={() => setShown(false)}>
              Hide this
            </button>
          </div>
        ) : (
          <p className="msg err" role="alert" key={state.at}>
            {state.message}
          </p>
        )
      ) : null}
    </div>
  );
}

/**
 * GEN-08: at the head of a new deviation, complaint or non-conformance, the file it starts from: read into the form's
 * empty boxes on request, and kept with the record when it is reported. On a complaint, a photograph only (Law 151).
 */
export function StartFromFile({ pictures = false, skip = [] }: { pictures?: boolean; skip?: string[] }) {
  return (
    <div className="start-file">
      <label className="fld">
        <span>{pictures ? "Start from a photograph of the pack or its label" : "Start from a file you already have"}</span>
        <input type="file" name="source" accept={pictures ? ".png,.jpg,.jpeg,image/png,image/jpeg" : ".pdf,.docx,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg"} />
        <small>
          {pictures
            ? "PNG or JPEG. Never the complainant's e-mail or letter: what they wrote is typed in below by you. The photograph is kept with the complaint."
            : "A photograph of the pack, the label or the log, a delivery note, or an e-mail saved as a PDF: PDF, Word (.docx), PNG or JPEG. It is kept with the report."}
        </small>
      </label>
      <FillFromFile input="source" skip={skip} pictures={pictures} />
    </div>
  );
}
