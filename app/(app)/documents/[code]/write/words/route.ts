import { revalidatePath } from "next/cache";
import { getDocument, getIssue } from "@/lib/documents";
import { publicMessage } from "@/lib/errors";
import { draftSource } from "@/lib/pack";
import { canWriteSop, makeSopPdf, textVersion, writtenKind, type TextSource } from "@/lib/sop-text";
import { addPicture, hold, keepWords, leave, NotKept, onItsPages, saveWords, takeOver } from "@/lib/sop-writing";
import { dataDir } from "@/lib/store/db";
import { paperOf } from "@/paper/paper";
import { printPdf } from "@/paper/print";
import { currentUser, db } from "@/server/context";

/**
 * DC-36: what the writing page sends while its author writes: it asks to write, keeps the words as they are typed, keeps a
 * picture, saves a version and leaves. Only AEGIS's own page is answered: the session cookie is sent to no other site, and
 * the address the request came from is checked as well. Typing is activity, so a session never ends in the middle of
 * writing (AC-06); nothing is sent while nothing is typed.
 */
const MAX_BODY = 9 * 1024 * 1024;
const answer = (body: object, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

function fromHere(request: Request): boolean {
  const origin = request.headers.get("origin"), host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  try {
    return !!origin && new URL(origin).host === host;
  } catch {
    return false;
  }
}

export async function POST(request: Request, { params }: { params: Promise<{ code: string }> }) {
  if (!fromHere(request)) return answer({ why: "refused", message: "This page can only be used from AEGIS itself." }, 403);
  const user = await currentUser();
  if (!user) return answer({ why: "signedOut", message: "Your session has ended. Sign in again in another window; what you wrote is kept in this browser." }, 401);
  if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY) return answer({ why: "refused", message: "This is too large to send at once." }, 413);
  const store = db(), url = new URL(request.url);
  const doc = getDocument(store, decodeURIComponent((await params).code)), issueId = Number(url.searchParams.get("issue"));
  const issue = getIssue(store, issueId);
  if (!doc || !issue || issue.document_id !== doc.id || !canWriteSop(store, user, issueId)) return answer({ why: "moved", message: "This text can no longer be written here. Load the page again." }, 409);
  try {
    const what = url.searchParams.get("do");
    if (what === "picture") return answer(addPicture(store, user, issueId, dataDir(), new Uint8Array(await request.arrayBuffer())));
    const body = (await request.json()) as Record<string, unknown>;
    if (what === "hold") return answer(hold(store, user, issueId, body.tab, { revision: body.revision, base: body.base }));
    if (what === "take") return answer(takeOver(store, user, issueId, body.tab));
    if (what === "keep") return answer(keepWords(store, user, issueId, { tab: body.tab, revision: body.revision, text: body.text }));
    if (what === "leave") {
      leave(store, user, issueId, { tab: body.tab, revision: body.revision, text: body.text });
      return answer({});
    }
    if (what === "version") {
      const kind = writtenKind(doc.type), text = textVersion(store, issueId, Number(body.no));
      return text && kind !== "Form" ? answer({ text: onItsPages(text, kind) }) : answer({ why: "refused", message: "That version is not here." }, 404);
    }
    if (what === "save") {
      const r = saveWords(store, user, issueId, { tab: body.tab, revision: body.revision, base: body.base, text: body.text, source: sourceOf(body.source) });
      let paper = "";
      if (r.status === "in_review" && r.saved) {
        // Once it is under review its paper is made again with it, so the two never differ (DC-31).
        if (r.missing.length) paper = `Saved, but the paper under review still says what it said before. Please write: ${r.missing.join("; ")}.`;
        else if (draftSource(store, getIssue(store, issueId)!) === "text") {
          try {
            await makeSopPdf(store, user, issueId, dataDir(), paperOf, printPdf);
          } catch (error) {
            paper = `Saved, but its paper was not made again: ${publicMessage(error)} Make it from the document's page.`;
          }
        }
      }
      for (const path of [`/documents/${doc.code}`, "/documents", "/"]) revalidatePath(path);
      revalidatePath("/", "layout");
      return answer({ ...r, paper });
    }
    return answer({ why: "refused", message: "Unknown request." }, 400);
  } catch (error) {
    if (error instanceof NotKept) return answer({ why: error.why, message: error.message, by: error.by }, 409);
    return answer({ why: "refused", message: publicMessage(error) }, 422);
  }
}

function sourceOf(value: unknown): TextSource | undefined {
  const v = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
  if (Number.isInteger(v.version)) return { version: v.version as number };
  return typeof v.file === "string" && typeof v.sha256 === "string" ? { file: v.file, sha256: v.sha256, ...(v.with === "Claude" ? { with: "Claude" as const } : {}) } : undefined;
}
