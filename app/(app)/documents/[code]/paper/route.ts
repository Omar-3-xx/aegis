import { cookies } from "next/headers";
import { canSeeIssue, getDocument, isReviewerOf, openIssue } from "@/lib/documents";
import { isWritten, latestSopText, pictureReader, sopFacts, typeWord } from "@/lib/sop-text";
import { dataDir } from "@/lib/store/db";
import { showTime } from "@/lib/time";
import { sessionUser } from "@/lib/users";
import { sopPaperHtml } from "@/paper/paper";
import { db, SESSION_COOKIE } from "@/server/context";
import { signInFirst } from "@/server/sign-in-first";

/**
 * DC-19: the preview of an SOP's paper, or of a form written in AEGIS (DC-25), from its latest saved text, for the people allowed to see the issue. It is
 * for reading on screen only: printing it prints a notice, never the paper. The PDF is the copy that is printed.
 */
export async function GET(request: Request, { params }: { params: Promise<{ code: string }> }) {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const store = db();
  const user = token ? sessionUser(store, token) : null;
  if (!user) return signInFirst(request);
  const notFound = () => new Response("Not found.", { status: 404 });
  const doc = getDocument(store, decodeURIComponent((await params).code));
  const issue = doc ? openIssue(store, doc.id) : null;
  if (!doc || !issue || !isWritten(doc.type)) return notFound();
  if (!canSeeIssue(user, issue, isReviewerOf(store, user.id, issue.id))) return notFound();
  const saved = latestSopText(store, issue.id);
  if (!saved) return new Response(`Nothing is saved yet. Save the ${typeWord(doc.type)}'s text first.`, { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  const html = sopPaperHtml(sopFacts(store, issue.id), saved.text, showTime(saved.saved_at), process.cwd(), `Preview · not for use · text saved ${showTime(saved.saved_at)} · the PDF is the copy that is printed`, pictureReader(store, doc.id, dataDir()));
  return new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
}
