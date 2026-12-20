import { AegisError, recordEvent, SYSTEM } from "./audit.ts";
import { cleanText } from "./doc-search.ts";
import { readFile } from "./files.ts";
import { readerModel, type Ask } from "./sop-reader.ts";
import type { Db } from "./store/db.ts";
import { nowIso } from "./time.ts";

/**
 * NV-11: the scans made searchable. A PDF of a controlled document with no words in it (a scan) is kept with empty
 * words for the search (NV-06). Each night Claude reads up to twenty of them, page by page as a person would, and AEGIS
 * keeps the words it gives for the search alone: the PDF, the document and its issue are never changed, and the screen
 * still opens the scan itself. Each try is in the audit trail, so a scan is tried once; one Claude cannot read stays a
 * scan. Only the file is sent, never who wrote or approved it. Without the key the scans wait, as before.
 */

export const SCANS_A_NIGHT = 20;
/** A larger file is left to be typed: it is too big to send in one piece. */
const MAX_BYTES = 20 * 1024 * 1024;
const READ = "Scan read by Claude";
const NOT_READ = "Scan not read by Claude";

const RULES = `You read a scanned page or pages of a controlled document of Sato Pharma's quality management system, AEGIS, so that its words can be found by search. Give every word you can read, in reading order, page after page: headings, paragraphs, lists and the words in tables, one cell after another. Keep the document's own language. Write nothing that is not on the page; leave out a word you cannot read. When there are no words at all, give an empty text.`;

const SCHEMA = { type: "object", properties: { text: { type: "string" } }, required: ["text"], additionalProperties: false } as const;

/** The scans of documents in use that Claude has not tried yet, at most `limit`, each with the title a person knows. */
export function scansWaiting(db: Db, limit = SCANS_A_NIGHT): { hash: string; name: string; size: number }[] {
  return db.prepare(
    `SELECT t.sha256 AS hash, MIN(d.code || ' issue ' || printf('%02d', i.issue_no)) AS name, MAX(f.size) AS size FROM file_texts t
     JOIN files f ON f.sha256 = t.sha256 AND f.mime = 'application/pdf'
     JOIN issues i ON COALESCE(i.effective_sha256, i.file_sha256) = t.sha256 JOIN documents d ON d.id = i.document_id
     WHERE t.content = '' AND d.cancelled = 0 AND i.status IN ('draft', 'in_review', 'approved', 'effective')
       AND NOT EXISTS (SELECT 1 FROM audit_events e WHERE e.entity = 'file' AND e.entity_ref = t.sha256 AND e.action IN ('${READ}', '${NOT_READ}'))
     GROUP BY t.sha256 ORDER BY MIN(t.made_at) LIMIT ?`,
  ).all(limit) as { hash: string; name: string; size: number }[];
}

/** NV-11: reads tonight's scans with Claude; says how many were read, how many could not be, and how many wait. */
export async function readScans(db: Db, dir: string, ask: Ask | null, limit = SCANS_A_NIGHT): Promise<string> {
  const waiting = scansWaiting(db, limit);
  if (!waiting.length) return "no scan waits";
  if (!ask) return `${waiting.length} scans wait: Claude's key is not on this server`;
  let read = 0;
  let not = 0;
  for (const s of waiting) {
    const said = (action: string, summary: string) => recordEvent(db, SYSTEM, { action, entity: "file", ref: s.hash, summary }, nowIso());
    if (s.size > MAX_BYTES) {
      said(NOT_READ, `The scan of ${s.name} is larger than 20 MB, so it was not sent to Claude. It stays a scan: its words are not in the search.`);
      not += 1;
      continue;
    }
    let bytes: Buffer;
    try {
      bytes = readFile(dir, s.hash);
    } catch {
      continue; // a missing or altered file is reported by the nightly checks, and tried again once it is put right
    }
    try {
      const answer = JSON.parse(await ask({
        system: RULES,
        schema: SCHEMA,
        task: "read",
        content: [{ type: "document", source: { type: "base64", media_type: "application/pdf", data: bytes.toString("base64") }, title: s.name }, { type: "text", text: `This is the scan of ${s.name}. Give its words.` }],
      })) as { text?: string };
      const words = cleanText(String(answer.text ?? ""));
      if (!words) {
        said(NOT_READ, `Claude (${readerModel()}) found no words in the scan of ${s.name}. It stays a scan.`);
        not += 1;
        continue;
      }
      db.prepare("UPDATE file_texts SET content = ?, made_at = ? WHERE sha256 = ?").run(words, nowIso(), s.hash);
      said(READ, `The words of the scan of ${s.name} were read by Claude (${readerModel()}) for the search: ${words.length} characters. The document and its PDF are unchanged.`);
      read += 1;
    } catch (error) {
      // Busy or out of reach: the scan is tried again another night. Anything else is said once, and it stays a scan.
      if (error instanceof AegisError && /busy|reached|connection/i.test(error.message)) break;
      said(NOT_READ, `Claude could not read the scan of ${s.name}: ${error instanceof Error ? error.message : String(error)} It stays a scan.`);
      not += 1;
    }
  }
  const left = scansWaiting(db, 1000).length;
  return `${read} scans read by Claude, ${not} could not be${left ? `, ${left} wait for another night` : ""}`;
}
