import { filesDir, readFile } from "@/lib/files";
import { openEvidence } from "@/lib/quality-record";
import { dataDir } from "@/lib/store/db";
import { currentUser, db } from "@/server/context";
import { signInFirst } from "@/server/sign-in-first";

/** CA-05, CC-06: a file kept as evidence of a CAPA or a change, only for a person who sees that record. Every opening is recorded. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await currentUser();
  if (!user) return signInFirst(request);
  const file = openEvidence(db(), user, Number((await params).id));
  if (!file) return new Response("Not found.", { status: 404 });
  const bytes = readFile(filesDir(dataDir()), file.sha256);
  const shown = file.mime === "application/pdf" || file.mime.startsWith("image/");
  return new Response(new Uint8Array(bytes), {
    headers: {
      "Content-Type": file.mime, "Content-Disposition": `${shown ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(file.name)}`,
      "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff",
    },
  });
}
