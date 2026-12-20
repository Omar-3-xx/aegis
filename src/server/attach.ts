import { AegisError } from "@/lib/audit";
import { readyDocument, type DocumentInput, type ReadyDocument } from "@/lib/issue-manager";
import { readerModel } from "@/lib/sop-reader";
import type { Db } from "@/lib/store/db";
import type { User } from "@/lib/users";
import { text, upload } from "./act";
import { keepUpload } from "./files";

/** A file, a link or a controlled document, whichever was given; null when none was. Two at once is a mistake worth saying. */
export async function documentOf(store: Db, form: FormData): Promise<DocumentInput | null> {
  const file = upload(form, "file");
  const url = text(form, "url").trim();
  const code = text(form, "code").trim();
  const given = [file, url, code].filter(Boolean).length;
  if (!given) return null;
  if (given > 1) throw new AegisError("Attach one thing at a time: a file, a link or a controlled document.");
  return { title: text(form, "title"), ...(file ? { sha256: await keepUpload(store, file, "any") } : url ? { url } : { code }) };
}

/**
 * GEN-08: the file a deviation, a complaint or a non-conformance was reported from ("source"), stored and ready to keep
 * with the record, and the model that filled the form from it when it did (the form then carries "filledFromFile").
 */
export async function sourceOf(store: Db, user: User, form: FormData): Promise<{ doc: ReadyDocument; filledWith: string | null } | null> {
  const file = upload(form, "source");
  if (!file) return null;
  const sha256 = await keepUpload(store, file, "any");
  return { doc: readyDocument(store, user, { title: `Reported from ${file.name}`.slice(0, 200), sha256 }), filledWith: text(form, "filledFromFile") ? readerModel() : null };
}
