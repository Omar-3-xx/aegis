import { AegisError } from "@/lib/audit";
import { filesDir, storeFile } from "@/lib/files";
import type { Db } from "@/lib/store/db";
import { dataDir } from "@/lib/store/db";

/** Stores an uploaded file by its fingerprint and returns the fingerprint. PDF is checked by its own first bytes. */
export async function keepUpload(db: Db, file: File | null, want: "pdf" | "pdf-or-image"): Promise<string> {
  if (!file) throw new AegisError(want === "pdf" ? "Please choose the PDF file." : "Please choose the scan (PDF, PNG or JPEG).");
  const mime = file.type || (file.name.toLowerCase().endsWith(".pdf") ? "application/pdf" : "");
  const allowed = want === "pdf" ? ["application/pdf"] : ["application/pdf", "image/png", "image/jpeg"];
  if (!allowed.includes(mime)) throw new AegisError(want === "pdf" ? "That file is not a PDF." : "A scan must be a PDF, PNG or JPEG file.");
  const bytes = new Uint8Array(await file.arrayBuffer());
  return storeFile(db, filesDir(dataDir()), file.name, mime, bytes);
}
