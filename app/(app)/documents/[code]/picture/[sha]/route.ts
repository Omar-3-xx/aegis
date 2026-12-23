import { getDocument, openIssue } from "@/lib/documents";
import { filesDir, readFile } from "@/lib/files";
import { askedOf } from "@/lib/review-notes";
import { canWriteSop, picturesOf } from "@/lib/sop-text";
import { dataDir } from "@/lib/store/db";
import { currentUser, db } from "@/server/context";

/** DC-36, DC-40: a picture of a text, for those who write it and those asked to review it. Everyone else reads it in the paper, where opening is recorded (DC-11). */
export async function GET(_: Request, { params }: { params: Promise<{ code: string; sha: string }> }) {
  const no = (status: number) => new Response(null, { status, headers: { "Cache-Control": "no-store" } });
  const user = await currentUser();
  if (!user) return no(401);
  const { code, sha } = await params, store = db();
  const doc = getDocument(store, decodeURIComponent(code)), issue = doc && openIssue(store, doc.id);
  if (!doc || !issue || !(canWriteSop(store, user, issue.id) || askedOf(store, issue.id, user.id))) return no(404);
  const mime = picturesOf(store, doc.id).get(sha);
  if (!mime) return no(404);
  // Its address is its fingerprint, so what is there never changes; it stays in this browser alone.
  return new Response(new Uint8Array(readFile(filesDir(dataDir()), sha)), { headers: { "Content-Type": mime, "Cache-Control": "private, max-age=86400, immutable" } });
}
