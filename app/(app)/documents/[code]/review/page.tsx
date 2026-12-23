import { notFound, redirect } from "next/navigation";
import { arabicOf, dateIn, inside } from "@/lib/arabic";
import { changedSince } from "@/lib/compare";
import { getDocument, openIssue, pad } from "@/lib/documents";
import { filesDir } from "@/lib/files";
import { wordPieces } from "@/lib/lines";
import { afterReview, askedOf, notesOf, pagesOf, settledNotes, unsentNotes } from "@/lib/review-notes";
import { answerBefore, papersToMake, replyBefore, reviewedTogether, whatIsReadTogether } from "@/lib/review-round";
import { numbersOf, richSchema } from "@/lib/rich";
import { sopFacts, sopTextVersions } from "@/lib/sop-text";
import { dataDir } from "@/lib/store/db";
import { cairoDay, showTime } from "@/lib/time";
import { paperPieces } from "@/paper/paper";
import { db, requireUser } from "@/server/context";
import { speakTo } from "@/server/lang";
import { ReviewPage, type SecondReading } from "@/ui/writing/review-page";

export async function generateMetadata({ params }: { params: Promise<{ code: string }> }) {
  return { title: `Review ${decodeURIComponent((await params).code)}` };
}

/**
 * DC-40, DC-42: a document under review is read and commented on here, on its own pages, by the person asked to review it.
 * What travels with it is reviewed the same way, each on its own page, and one answer goes for all of it.
 */
export default async function ReviewDocumentPage({ params }: { params: Promise<{ code: string }> }) {
  const user = await requireUser(), store = db();
  const doc = getDocument(store, decodeURIComponent((await params).code));
  if (!doc) notFound();
  const issue = openIssue(store, doc.id), own = issue && askedOf(store, issue.id, user.id);
  if (!issue || !own) {
    const to = afterReview(store, user, doc);
    if (!to) notFound();
    redirect(to);
  }
  const { lang, say } = await speakTo(user);
  const items = reviewedTogether(store, issue.id), main = items[0], here = { doc, issue };
  const answers = askedOf(store, main.issue.id, user.id) ?? own;
  const before = answerBefore(store, main.issue.id, user.id);
  const since = before ? await changedSince(store, filesDir(dataDir()), main.issue.id, before) : [];

  const pages = pagesOf(store, here), facts = sopFacts(store, issue.id);
  const names = pages ? numbersOf(richSchema.nodeFromJSON(pages.text), facts.forms.length > 0).parts.map((p) => p.name) : [];
  const version = sopTextVersions(store, issue.id), sent = !!pages && pages.saved_at <= own.assigned_at;
  const day = dateIn(lang, cairoDay(pages && !sent ? pages.saved_at : own.assigned_at));

  const waits = papersToMake(store, main.issue.id).map((p) => p.doc.code).join(", ");
  const written = unsentNotes(store, main.issue.id, user.id);
  return (
    <ReviewPage
      key={`${own.id}:${pages?.sha256 ?? ""}`}
      lang={lang}
      me={{ id: user.id, name: user.name }}
      code={doc.code}
      title={doc.title}
      issueId={issue.id}
      issueNo={pad(issue.issue_no, 2)}
      answer={{ code: main.doc.code, reviewId: answers.id, read: whatIsReadTogether(store, main.issue.id) }}
      due={dateIn(lang, own.due_on)}
      text={
        pages
          ? {
              rich: pages.text, sha: pages.sha256, pieces: paperPieces(facts, names, showTime(pages.saved_at)), forms: facts.forms.map((f) => f.code),
              version: sent ? say(`Version ${version}, as sent on ${day}`, `النسخة ${version}، كما أُرسلت في ${inside(day)}`) : say(`Version ${version}, saved on ${day}`, `النسخة ${version}، حُفظت في ${inside(day)}`),
            }
          : null
      }
      second={before ? secondOf() : null}
      first={notesOf(store, own.id)}
      together={items.filter((p) => p.issue.id !== issue.id).map((p) => ({
        code: p.doc.code, title: p.doc.title, count: written.filter((n) => n.issue_id === p.issue.id).length, changed: since.some((s) => s.doc.id === p.doc.id),
      }))}
      blocked={waits ? say(`${waits} was changed after its paper was made. You can read and comment now, and answer as soon as its paper is made again.`, `تغيّرت ${inside(waits)} بعد إعداد نسختها الورقية. يمكنك القراءة وكتابة الملاحظات الآن، ثم الرد بعد إعدادها من جديد.`) : ""}
    />
  );

  /** What was done about their comments, and what else changed here since they answered. Null when there is nothing of either on this document. */
  function secondOf(): SecondReading | null {
    const old = settledNotes(store, here, user.id), change = since.find((s) => s.doc.id === doc!.id), first = main.issue.id === issue!.id;
    const said = first && before!.outcome === "comments" ? (before!.comments ?? "") : "";
    // The reply they have not read yet: the one to their last answer. When every comment was answered on its line, there is no other.
    const reply = first && !before!.ended ? replyBefore(store, issue!.id, own!.round) : null;
    if (!first && !old.length && !change) return null;
    const told = (line: string) => say(line, arabicOf(line) ?? line);
    return {
      said, old, rows: change?.rows ?? [], also: (change?.also ?? []).map(told), why: change?.why ? told(change.why) : null, again: !!before!.ended,
      reply: reply && reply.round === before!.round && !JSON.parse(reply.details).counted ? { by: reply.decider ?? "", words: reply.reason } : null,
      pieces: Object.fromEntries(old.flatMap((o) => (o.now !== null && o.now !== o.was ? [[o.id, wordPieces(o.was, o.now)]] : []))),
    };
  }
}
