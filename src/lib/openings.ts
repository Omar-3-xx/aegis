/**
 * DC-11: how a document's file was opened, for its record in the audit trail. Read inside its own page, it is a read;
 * saved, or opened in its own window where it may be printed, it is a print or download. Kept apart from the store so
 * that the page's reader, which runs in the browser, asks for the file by the same address the record is read from.
 */
export type Opening = "file" | "scan" | "read";

/** The address the document's own page reads an issue from. */
export const readHref = (issueId: number) => `/files/${issueId}/file?view=page`;

export function openingOf(what: string, asked: URLSearchParams): Opening {
  if (what === "scan") return "scan";
  return what === "file" && asked.get("download") !== "1" && asked.get("view") === "page" ? "read" : "file";
}
