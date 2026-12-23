import { fileInfo, filesDir, readFile } from "@/lib/files";
import { photoOf } from "@/lib/report";
import { dataDir } from "@/lib/store/db";
import { currentUser, db } from "@/server/context";
import { signInFirst } from "@/server/sign-in-first";

/** RP-02: the photo of a report, only for a person who sees that report. */
export async function GET(request: Request, { params }: { params: Promise<{ sha: string }> }) {
  const user = await currentUser();
  if (!user) return signInFirst(request);
  const { sha } = await params;
  const photo = /^[0-9a-f]{64}$/.test(sha) ? photoOf(db(), user, sha) : null;
  const file = photo && fileInfo(db(), photo.sha256);
  if (!file) return new Response("Not found.", { status: 404 });
  return new Response(new Uint8Array(readFile(filesDir(dataDir()), file.sha256)), {
    headers: { "Content-Type": file.mime, "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(file.name)}`, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
  });
}
