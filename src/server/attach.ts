import { AegisError } from "@/lib/audit";
import type { DocumentInput } from "@/lib/issue-manager";
import type { Db } from "@/lib/store/db";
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
