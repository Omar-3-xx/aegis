import { AegisError } from "@/lib/audit";
import { filesDir, storeFile } from "@/lib/files";
import type { Db } from "@/lib/store/db";
import { dataDir } from "@/lib/store/db";
import { DOCX_MIME, isDocx } from "@/lib/word";

/**
 * Stores an uploaded file by its fingerprint and returns the fingerprint. A PDF is checked by its own first bytes;
 * a Word source (DC-18) by being a Word file AEGIS can open and mark.
 */
export async function keepUpload(db: Db, file: File | null, want: "pdf" | "pdf-or-image" | "photo" | "docx" | "any"): Promise<string> {
  if (!file) throw new AegisError(want === "pdf" ? "Please choose the PDF file." : want === "docx" ? "Please choose the Word (.docx) file." : want === "any" ? "Please choose the file." : want === "photo" ? "Please choose the photo." : "Please choose the scan (PDF, PNG or JPEG).");
  const lower = file.name.toLowerCase();
  const mime = lower.endsWith(".docx") ? DOCX_MIME : file.type || (lower.endsWith(".pdf") ? "application/pdf" : "");
  const allowed = want === "pdf" ? ["application/pdf"] : want === "docx" ? [DOCX_MIME] : want === "photo" ? ["image/png", "image/jpeg"] : ["application/pdf", "image/png", "image/jpeg", ...(want === "any" ? [DOCX_MIME] : [])];
  if (!allowed.includes(mime)) {
    throw new AegisError(want === "pdf" ? "That file is not a PDF." : want === "docx" ? "That file is not a Word (.docx) file. An older .doc file must first be saved as .docx in Word." : want === "any" ? "A file attached to an issue is a PDF, Word (.docx), PNG or JPEG file." : want === "photo" ? "A photo is a JPEG or a PNG picture." : "A scan must be a PDF, PNG or JPEG file.");
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (mime === DOCX_MIME && !isDocx(bytes)) throw new AegisError("That file is not a Word (.docx) file AEGIS can open.");
  return storeFile(db, filesDir(dataDir()), file.name, mime, bytes);
}
