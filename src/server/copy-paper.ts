import { headers } from "next/headers";
import { AegisError } from "@/lib/audit";
import type { CopyRow } from "@/lib/copies";
import { stampCopies, type CopyPrint } from "@/lib/copy-stamp";
import { getIssue } from "@/lib/documents";
import { fileInfo, filesDir, readFile } from "@/lib/files";
import { dataDir, type Db } from "@/lib/store/db";

/** PC-02: the stamped paper of copies of one issue. The code on it opens the copy at the address AEGIS is read from now. */
export async function copyPaper(store: Db, prints: (Omit<CopyPrint, "link"> & { copy: CopyRow })[]): Promise<Uint8Array> {
  const issue = getIssue(store, prints[0].copy.issue_id)!;
  const hash = issue.effective_sha256 ?? issue.file_sha256;
  if (!hash || fileInfo(store, hash)?.mime !== "application/pdf") throw new AegisError("This issue has no PDF to print.");
  const from = await headers();
  const host = from.get("x-forwarded-host") ?? from.get("host") ?? "localhost";
  const scheme = from.get("x-forwarded-proto")?.split(",")[0] ?? "http";
  return stampCopies(new Uint8Array(readFile(filesDir(dataDir()), hash)), prints.map((p) => ({ ...p, link: `${scheme}://${host}/c/${p.copy.id}` })));
}
