import { actorOf } from "@/lib/users";
import { recordEvent } from "@/lib/audit";
import { fileInfo, filesDir, readFile } from "@/lib/files";
import { requestByNumber, seesRequest } from "@/lib/sop-requests";
import { dataDir } from "@/lib/store/db";
import { currentUser, db } from "@/server/context";
import { signInFirst } from "@/server/sign-in-first";

/** DC-45: the scan of a signed request, QAS001-F01, only for a person who reads that request. Every opening is recorded. */
export async function GET(request: Request, { params }: { params: Promise<{ number: string }> }) {
  const user = await currentUser();
  if (!user) return signInFirst(request);
  const r = requestByNumber(db(), decodeURIComponent((await params).number));
  const file = r?.scan_sha256 && seesRequest(db(), user, r) ? fileInfo(db(), r.scan_sha256) : null;
  if (!r || !file) return new Response("Not found.", { status: 404 });
  recordEvent(db(), actorOf(user), { action: "File opened", entity: "request", ref: r.number, summary: `${user.name} opened the signed form of ${r.number}.` });
  return new Response(new Uint8Array(readFile(filesDir(dataDir()), file.sha256)), {
    headers: { "Content-Type": file.mime, "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(file.name)}`, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
  });
}
