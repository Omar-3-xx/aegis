"use server";

import { AegisError } from "@/lib/audit";
import { getDocument, getIssue } from "@/lib/documents";
import { publicMessage } from "@/lib/errors";
import { formFromWord } from "@/lib/form-import";
import { sopInTemplate, wordFileName, type Imported, type ImportState } from "@/lib/sop-import";
import { fileKind, readAnyDocument, startReading } from "@/lib/sop-reader";
import { canWriteSop, writtenKind } from "@/lib/sop-text";
import { currentUser, db } from "@/server/context";

/**
 * AC-06: typing is activity. A page with a box to write in sends this while someone types, so a session ends after 15
 * minutes with no key pressed, never in the middle of writing. Nothing is recorded; it only says the session is still in
 * use. The 12-hour limit on any session is unchanged.
 */
export async function stillWritingAction(): Promise<boolean> {
  return !!(await currentUser());
}

/**
 * DC-23 and DC-26: reads an SOP (or a form) from a file and gives its text back to the page, to be checked and saved.
 * A Word file in Quality's template is read by AEGIS itself, word for word (DC-23). Any other document (a PDF, a scan
 * or a photograph, Excel, PowerPoint, a text or web page, a Word file in another layout) is placed in the template by
 * Claude, and what it wrote is checked against the file (DC-26). Nothing is saved or recorded here: the save that
 * follows records the file's name and fingerprint, and whether Claude placed it.
 */
export async function importWordAction(code: string, issueId: number, _: ImportState, form: FormData): Promise<ImportState> {
  const at = Date.now();
  try {
    const user = await currentUser();
    if (!user) return { ok: false, message: "Your session has ended. Sign in again; what you wrote is kept in this browser.", at };
    const store = db();
    const doc = getDocument(store, code);
    if (!doc || !canWriteSop(store, user, issueId) || getIssue(store, issueId)?.document_id !== doc.id) throw new AegisError("Only Document Control or the author can write this document.");
    const file = form.get("sourceFile");
    if (!(file instanceof File) || !file.size) throw new AegisError("Choose the file first.");
    const bytes = new Uint8Array(await file.arrayBuffer());
    const name = wordFileName(file.name);
    const kind = writtenKind(doc.type);
    let read: Imported | null = null;
    // DC-27: a policy, a manual, a report or an appendix has no template of Quality's to read it by: Claude reads it.
    if (kind !== "Document" && fileKind(bytes, name).kind === "docx") {
      if (kind === "Form") read = formFromWord(bytes, name, doc.title);
      // In Quality's template, AEGIS reads it itself; laid out another way, Claude places it (sopInTemplate).
      else read = sopInTemplate(bytes, name);
    }
    if (read) {
      const missing = read.notFound.length ? ` Not in the file: ${read.notFound.join(", ")}.` : "";
      const what = kind === "Form" ? "" : `: ${read.found.join(", ")}`;
      return { ok: true, message: `Read from ${name}${what}.${missing} Check ${kind === "Form" ? "it against the file" : "each section"}, then press Save. Nothing is saved until you do.`, at, read };
    }
    const done = startReading(user.id);
    try {
      read = await readAnyDocument(bytes, name, kind);
    } finally {
      done();
    }
    const missing = read.notFound.length ? ` Not in the file: ${read.notFound.join(", ")}.` : "";
    return { ok: true, message: `Claude ${kind === "Document" ? "read" : "placed"} ${name} ${kind === "Document" ? "in its own sections" : "in the template"}: ${read.found.join(", ")}.${missing} Check what is listed below against the file, then press Save. Nothing is saved until you do.`, at, read };
  } catch (error) {
    return { ok: false, message: publicMessage(error), at };
  }
}
