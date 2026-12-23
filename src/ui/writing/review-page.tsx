"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { countAr, inside, sayIn, type Lang, type Say } from "@/lib/arabic";
import type { Piece, Row } from "@/lib/lines";
import { readHref } from "@/lib/openings";
import type { Note, Settled } from "@/lib/review-notes";
import type { Rich } from "@/lib/rich";
import { countOf } from "@/lib/words";
import type { PaperPieces } from "@/paper/paper";
import { readingAction, sendReviewAction } from "../../../app/(app)/documents/[code]/review/actions";
import { Changes, Pieces } from "../changes";
import { Beside, By, NARROW, SIDE, type Card } from "./cards";
import type { Editor, Seen } from "./editor";
import type { Spot } from "./marks";
import { useMine, type Mine } from "./own-comments";
import { Foot, Parts, useAsk, useToast, useWholeWindow } from "./shell";
import "./writing.css";

/**
 * DC-40, DC-42: a document is reviewed on the pages it is printed on. Its reviewer presses a line and writes beside it; the
 * text itself is locked. Whoever is asked a second time opens on what was done about their comments and what else changed,
 * and the whole text is one press away.
 */
export type Together = { code: string; title: string; count: number; changed: boolean };
export type SecondReading = {
  /** What they answered in the box, before comments stood on the lines, and the author's reply to it. */
  said: string; reply: { by: string; words: string } | null;
  old: Settled[]; pieces: Record<number, Piece[]>;
  rows: Row[]; also: string[]; why: string | null;
  /** Their answer ended because the document was changed (DC-31): their comments are beside the text again, to send, change or delete. */
  again: boolean;
};
const comments = (say: Say, n: number) => say(countOf(n, "comment"), countAr(n, "ملاحظة واحدة", "ملاحظتين", "ملاحظات", "ملاحظة"));

export function ReviewPage({ lang, me, code, title, issueId, issueNo, answer, due, text, second, first, together, blocked }: {
  lang: Lang; me: { id: number; name: string };
  code: string; title: string; issueId: number; issueNo: string;
  /** The one answer on everything reviewed together: whose page it is on, the review it answers, and what is read now. */
  answer: { code: string; reviewId: number; read: string };
  due: string;
  /** The text on its pages; null for a PDF that was uploaded. */
  text: { rich: Rich; sha: string; pieces: PaperPieces; forms: string[]; version: string } | null;
  second: SecondReading | null;
  first: Note[];
  /** The other documents reviewed with this one, with the comments written on each. */
  together: Together[];
  /** Why nobody can answer yet; empty when they can. */
  blocked: string;
}) {
  const say = sayIn(lang), router = useRouter();
  const layer = useRef<HTMLDivElement>(null), desk = useRef<HTMLDivElement>(null), host = useRef<HTMLDivElement>(null), editor = useRef<Editor | null>(null);
  const [toast, tell] = useToast(), [question, ask] = useAsk();
  const [seen, setSeen] = useState<Seen | null>(null), [words, setWords] = useState(0), [spots, setSpots] = useState<Spot[]>([]);
  const [broken, setBroken] = useState(false), [problem, setProblem] = useState(""), [near, setNear] = useState(""), [busy, setBusy] = useState(false);
  const [view, setView] = useState<"changed" | "text">(second ? "changed" : "text");
  const mine = useMine({ issueId, userId: me.id, text: text?.sha ?? null, first, say }), now = useRef(mine);
  now.current = mine;
  useWholeWindow(layer);

  const general = say("On the whole document", "على الوثيقة كلها");
  useEffect(() => {
    const back = (n: number) => n && tell(say("What you wrote here last time and did not save is back.", "عاد ما كتبته هنا المرة السابقة ولم يُحفظ."));
    if (!text) return void back(now.current.restore());
    let gone = false;
    void import("./editor").then(({ openEditor }) => {
      if (gone) return;
      editor.current = openEditor(desk.current!, host.current!, {
        code, issueId, pieces: text.pieces, forms: text.forms, text: text.rich, mayWrite: false,
        sendPicture: () => Promise.reject(new Error("")), say: tell, ask, listed: () => undefined, seen: setSeen, changed: () => undefined, save: () => undefined,
        settled: (_, n) => setWords(n),
        notes: {
          marks: marksOf(now.current.list), side: () => (matchMedia(NARROW).matches ? 0 : SIDE),
          press: (id) => now.current.choose(id), spots: setSpots, near: setNear,
          pick: (at) => now.current.start(at),
          none: (why) => tell(why === "head" ? say("This heading belongs to the template. Press a line under it.", "هذا العنوان من القالب. اضغط على سطر تحته.") : say(`AEGIS fills in this part by itself. To comment on it, press “${general}”.`, `هذا الجزء يكتبه AEGIS. لكتابة ملاحظة عليه، اضغط «${general}».`)),
        },
      });
      editor.current.setWriting(false);
      void readingAction(issueId);
      back(now.current.restore());
    }).catch(() => setBroken(true));
    return () => {
      gone = true;
      editor.current?.close();
      editor.current = null;
    };
    // The page opens one text. When it is changed meanwhile, the answer is not taken and the page is loaded again.
  }, []);

  const marked = JSON.stringify(marksOf(mine.list));
  useEffect(() => {
    editor.current?.marks(JSON.parse(marked), mine.on);
  }, [marked, mine.on]);

  const own = mine.list.filter((m) => m.id !== null || m.words.trim()).length, n = own + together.reduce((sum, t) => sum + t.count, 0);
  const counts = useMemo(() => {
    const out = new Map<string, number>();
    for (const s of spots) out.set(s.part, (out.get(s.part) ?? 0) + 1);
    return out;
  }, [spots]);
  const others = together.length, all = others
    ? say(`${answer.code} and the ${others === 1 ? "document" : countOf(others, "document")} reviewed with it`, `${inside(answer.code)} و${countAr(others, "وثيقة واحدة", "وثيقتين", "وثائق", "وثيقة")} معها`)
    : say(answer.code, inside(answer.code));

  async function leave(to: string) {
    if (!(await mine.flush())) return tell(say("One comment is not saved yet. Save it or delete it first.", "توجد ملاحظة لم تُحفظ. احفظها أو احذفها أولًا."));
    router.push(to);
  }
  async function send(outcome: "comments" | "no_comments") {
    if (!(await mine.flush())) return tell(say("One comment is not saved yet. Save it or delete it first.", "توجد ملاحظة لم تُحفظ. احفظها أو احذفها أولًا."));
    if (outcome === "no_comments" && n) return tell(say(`You wrote ${countOf(n, "comment")}. Send ${n === 1 ? "it" : "them"}, or delete ${n === 1 ? "it" : "them"} first.`, `كتبت ${comments(say, n)}. أرسلها، أو احذفها أولًا.`));
    if (!(await ask(outcome === "comments"
      ? {
          title: say(`Send your ${countOf(n, "comment")} on ${all}?`, `إرسال ${comments(say, n)} على ${all}؟`), go: true,
          text: say(`This is your answer. The author reads each comment${text ? " on its line" : ""} and answers it. Once sent, a comment is not changed.`, `هذا هو ردك. يقرأ الكاتب كل ملاحظة${text ? " على سطرها" : ""} ويرد عليها. بعد الإرسال لا تتغير الملاحظة.`),
          no: say("Not yet", "ليس الآن"), yes: say("Send", "إرسال"),
        }
      : {
          title: say(`No comments on ${all}?`, `لا توجد ملاحظات على ${all}؟`), go: true,
          text: say("This is your answer: you read it, and it can go on as it is.", "هذا هو ردك: قرأتها، ويمكن أن تمضي كما هي."),
          no: say("Not yet", "ليس الآن"), yes: say("Record it", "تسجيل الرد"),
        }))) return;
    setBusy(true);
    setProblem("");
    try {
      const r = await sendReviewAction(answer.code, answer.reviewId, outcome, answer.read);
      if (r.ok) return router.push(r.to);
      setProblem(r.message);
    } catch {
      setProblem(say("AEGIS did not answer, so nothing was sent. Your comments are saved: try again in a moment.", "لا يوجد رد من AEGIS، فلم يُرسل شيء. ملاحظاتك محفوظة: حاول مرة أخرى بعد قليل."));
    }
    setBusy(false);
  }
  const drop = async (m: Mine) => {
    if (m.id !== null && !(await ask({ title: say("Delete this comment?", "حذف هذه الملاحظة؟"), text: m.saved, no: say("Keep it", "إبقاء"), yes: say("Delete it", "حذف") }))) return;
    const why = await mine.drop(m.key);
    if (why) tell(why);
  };

  const cards: Card[] = mine.list.map((m) => ({
    id: m.key, tone: "open",
    node: <Own m={m} on={mine.on === m.key} name={me.name} say={say} general={general} write={(w) => mine.write(m.key, w)} save={async () => (await mine.save(m.key)) && mine.choose(null)} drop={() => void drop(m)} close={() => (mine.choose(null), editor.current?.focus())} />,
  }));
  const show = (line: number | string) => {
    setView("text");
    requestAnimationFrame(() => {
      if (!editor.current?.toLine(line)) tell(say("AEGIS could not find this line on the page. Look for it in the text.", "لم يُعثر على هذا السطر في الصفحة. ابحث عنه في النص."));
    });
  };

  return (
    <div className="wp" ref={layer} lang={lang} dir="ltr">
      <header className="wp-top">
        <a className="wp-back" href={`/documents/${answer.code}`} onClick={(e) => (e.preventDefault(), void leave(`/documents/${answer.code}`))}>
          <span aria-hidden="true">←</span> {answer.code}
        </a>
        <div className="wp-name">
          <h1 lang="en">{code === answer.code ? title : `${code} ${title}`}</h1>
          <p dir="auto">
            <em>{say(`In review, issue ${issueNo}.`, `تحت المراجعة، الإصدار ${issueNo}.`)}</em> {say(`Answer by ${due}`, `الرد قبل ${due}`)}
          </p>
        </div>
        <button type="button" className="wp-act" disabled={busy || !!blocked} onClick={() => void send("no_comments")}>{say("I have no comments", "لا توجد ملاحظات")}</button>
        <button type="button" className="wp-act wp-go" disabled={busy || !!blocked || !n} aria-busy={busy} onClick={() => void send("comments")}>
          {busy ? say("Sending…", "جارٍ الإرسال…") : n ? say(`Send my ${countOf(n, "comment")}`, `إرسال ${comments(say, n)}`) : say("Send my comments", "إرسال ملاحظاتي")}
        </button>
      </header>

      {blocked ? <div className="wp-told bad" role="alert"><p dir="auto">{blocked}</p></div> : null}
      {problem ? (
        <div className="wp-told bad" role="alert">
          <p dir="auto">{problem}</p>
          <button type="button" className="wp-act wp-go" onClick={() => location.reload()}>{say("Load the page again", "تحميل الصفحة من جديد")}</button>
        </div>
      ) : null}
      <div className="wp-told">
        <p dir="auto">
          {view === "changed"
            ? say("Read what was done about your comments and what else changed, then answer.", "اقرأ ما تم في ملاحظاتك وما تغيّر غيرها، ثم اكتب ردك.")
            : text
              ? say("Press any line to write a comment on it. The text is locked while you read it.", "اضغط على أي سطر لكتابة ملاحظة عليه. النص مقفول أثناء القراءة.")
              : say("This document is an uploaded PDF, so a comment is on the whole of it. Say in it which page and which line you mean.", "هذه الوثيقة ملف PDF، لذلك تكون الملاحظة عليها كلها. اكتب فيها رقم الصفحة والسطر.")}
        </p>
        {second ? (
          <span className="wp-tabs" role="group" aria-label={say("What to read", "ما يُقرأ")}>
            <button type="button" className="wp-act" aria-pressed={view === "changed"} onClick={() => setView("changed")}>{say("What changed", "ما تغيّر")}</button>
            <button type="button" className="wp-act" aria-pressed={view === "text"} onClick={() => setView("text")}>{say("The whole text", "النص كله")}</button>
          </span>
        ) : null}
        {together.length ? (
          <span className="nt-with">
            <span dir="auto">{say("Reviewed with it:", "تُراجع معها:")}</span>
            {together.map((t) => (
              <Link key={t.code} href={`/documents/${t.code}/review`} title={t.title} onClick={(e) => (e.preventDefault(), void leave(`/documents/${t.code}/review`))}>
                {t.code}
                {t.count ? <b className="nt-n"><i aria-hidden="true" />{t.count}</b> : null}
                {t.changed ? <small dir="auto">{say("changed", "تغيّرت")}</small> : null}
              </Link>
            ))}
          </span>
        ) : null}
      </div>

      <div className="wp-mid">
        {text ? <Parts seen={seen} label={say("Sections", "الأقسام")} go={(no) => (setView("text"), requestAnimationFrame(() => editor.current?.goToPart(no)))} counts={counts} /> : null}
        <div className="wp-desk nt-desk" ref={desk} inert={view === "changed"}>
          {broken ? <p className="wp-broken" role="alert" dir="auto">{say("The text did not open. Check the connection and load the page again.", "لم يُفتح النص. راجع الاتصال ثم حمّل الصفحة من جديد.")}</p> : null}
          {text ? <div ref={host} /> : <Pdf issueId={issueId} title={title} say={say} />}
          <Beside
            desk={desk} head={say("Your comments", "ملاحظاتك")} cards={cards} spots={spots} on={mine.on} choose={mine.choose} show={say("Show", "عرض")} hide={say("Hide", "إخفاء")}
            tools={<button type="button" className="wp-act" onClick={() => mine.start(null)}>{general}</button>}
          />
        </div>
        {second && view === "changed" ? <Second s={second} back={second.again ? own : 0} me={me.name} say={say} show={text ? show : null} whole={() => setView("text")} /> : null}
      </div>

      {text ? (
        <Foot seen={view === "text" ? seen : null} zoom={(by) => editor.current?.zoom(by)} say={say}>
          <span dir="auto">{words ? say(`${words.toLocaleString("en")} words`, `${words.toLocaleString("en")} كلمة`) : ""}</span>
          <span dir="auto">{text.version}</span>
        </Foot>
      ) : null}
      <p className="nt-heard" role="status" dir="auto">{near}</p>
      {toast}
      {question}
      <p className="wp-print">{say(`This page is where ${code} is reviewed, and it is not printed. Its paper is printed from the document’s own page, where AEGIS records each copy.`, `هذه صفحة مراجعة ${inside(code)} ولا تُطبع. تُطبع الوثيقة من صفحتها، حيث يسجل AEGIS كل نسخة.`)}</p>
    </div>
  );
}

const marksOf = (list: Mine[]) => list.flatMap((m) => (m.from !== null && m.to !== null ? [{ id: m.key, from: m.from, to: m.to }] : []));

/** One comment of the reviewer: its words, or the box they are written in while it is open. */
function Own({ m, on, name, say, general, write, save, drop, close }: { m: Mine; on: boolean; name: string; say: Say; general: string; write: (words: string) => void; save: () => void; drop: () => void; close: () => void }) {
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (on) box.current?.focus({ preventScroll: true });
  }, [on, m.from, m.to]);
  return (
    <>
      <By name={name} state={m.place ? null : general} />
      {m.said ? <p className="nt-said">{m.place}: {m.said}</p> : null}
      {on ? (
        <>
          <textarea
            ref={box} rows={2} maxLength={4000} dir="auto" value={m.words} aria-label={m.place ? say(`Your comment on ${m.place}: ${m.said}`, `ملاحظتك على ${inside(m.place)}: ${inside(m.said)}`) : say("Your comment on the whole document", "ملاحظتك على الوثيقة كلها")}
            onChange={(e) => write(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) (e.preventDefault(), save());
              else if (e.key === "Escape") (e.preventDefault(), close());
            }}
          />
          <p className="nt-acts">
            <button type="button" className="wp-act wp-go" disabled={m.busy || !m.words.trim()} aria-busy={m.busy} onClick={(e) => (e.stopPropagation(), save())}>{m.busy ? say("Saving…", "جارٍ الحفظ…") : say("Save", "حفظ")}</button>
            <button type="button" className="wp-act" onClick={(e) => (e.stopPropagation(), drop())}>{say("Delete", "حذف")}</button>
          </p>
        </>
      ) : (
        <p className="nt-words" dir="auto" tabIndex={0}>{m.words}</p>
      )}
      {m.bad ? <p className="nt-bad" role="alert" dir="auto">{m.bad}</p> : null}
    </>
  );
}

/** A PDF that was uploaded, read here. Opening it is recorded where the file is sent from (DC-11). */
function Pdf({ issueId, title, say }: { issueId: number; title: string; say: Say }) {
  const [inPage, setInPage] = useState<boolean | null>(null);
  useEffect(() => {
    setInPage(navigator.pdfViewerEnabled !== false);
  }, []);
  if (inPage === null) return <div className="nt-pdf" />;
  return (
    <div className="nt-pdf">
      {inPage ? <iframe src={`${readHref(issueId)}#toolbar=0&navpanes=0&view=FitH`} title={title} /> : <a className="wp-act wp-go" href={`/files/${issueId}/file`} target="_blank" rel="noopener">{say("Open the document", "فتح الوثيقة")}</a>}
    </div>
  );
}

/** DC-42: each comment of last time with its answer and its line then and now, then everything else that changed. */
function Second({ s, back, me, say, show, whole }: { s: SecondReading; back: number; me: string; say: Say; show: ((line: number | string) => void) | null; whole: () => void }) {
  // What is already shown under a comment is not shown twice.
  const told = new Set(s.old.map((o) => (o.now === null ? `-${o.was}` : `${o.was}\n${o.now}`)));
  const rows = s.rows.filter((r) => !(r.kind === "changed" ? told.has(`${r.from.text}\n${r.to.text}`) : r.kind === "removed" && told.has(`-${r.para.text}`)));
  const others = rows.some((r) => r.kind !== "same") || s.also.length || s.why;
  const h = (children: ReactNode) => <h2 dir="auto">{children}</h2>;
  return (
    <div className="nt-second" tabIndex={-1}>
      <div>
        {back ? <p className="nt-back" dir="auto">{say(`The document was changed, so your answer is asked for again. Your ${countOf(back, "comment")} ${back === 1 ? "is" : "are"} still beside the text: send ${back === 1 ? "it" : "them"} again, change ${back === 1 ? "it" : "them"} or delete ${back === 1 ? "it" : "them"}.`, `تغيّرت الوثيقة، لذلك يُطلب ردك من جديد. لك بجانب النص ${comments(say, back)}: يمكنك إرسالها كما هي أو تعديلها أو حذفها.`)}</p> : null}
        {s.said || s.reply ? (
          <section>
            {h(say("Your answer before", "ردك السابق"))}
            {s.said ? <div className="nt-old"><By name={me} /><p className="nt-words" dir="auto">{s.said}</p></div> : null}
            {s.reply ? <div className="nt-old"><By name={s.reply.by} /><p className="nt-words" dir="auto">{s.reply.words}</p></div> : null}
          </section>
        ) : null}
        {s.old.length ? (
          <section>
            {h(say(`Your ${s.old.length === 1 ? "comment" : countOf(s.old.length, "comment")}, and what was done`, s.old.length === 1 ? "ملاحظتك، وما تم فيها" : `ملاحظاتك (${s.old.length})، وما تم فيها`))}
            <ol>
              {s.old.map((o) => (
                <li key={o.id} className="nt-old">
                  <p className="where" dir="auto">{o.place || say("On the whole document", "على الوثيقة كلها")}</p>
                  <By name={me} />
                  <p className="nt-words" dir="auto">{o.comment}</p>
                  {o.answer ? (
                    <div className="nt-answer">
                      <By name={o.answer.by} state={o.answer.kind === "changed" ? say("Changed", "تم التعديل") : say("Not changed", "بلا تعديل")} />
                      {o.answer.words ? <p className="nt-words" dir="auto">{o.answer.words}</p> : null}
                    </div>
                  ) : null}
                  {o.from_pos === null ? null : o.now === null ? (
                    <><p className="nt-line" dir="auto">{say("The line was taken out:", "حُذف السطر:")}</p><p className="cmp-line" lang="en" dir="ltr"><del>{o.was}</del></p></>
                  ) : o.now === o.was ? (
                    <><p className="nt-line" dir="auto">{say("The line says what it said:", "السطر كما كان:")}</p><p className="cmp-line" lang="en" dir="ltr">{o.now}</p></>
                  ) : (
                    <><p className="nt-line" dir="auto">{say("The line then and now:", "السطر قبل وبعد:")}</p><p className="cmp-line" lang="en" dir="ltr"><Pieces pieces={s.pieces[o.id]} /></p></>
                  )}
                  {show && o.at ? <button type="button" className="wp-act" onClick={() => show(o.at!.from)}>{say("Show it on the page", "عرضه على الصفحة")}</button> : null}
                </li>
              ))}
            </ol>
          </section>
        ) : null}
        <section>
          {h(s.old.length ? say("The other changes", "التغييرات الأخرى") : say("What changed since you answered", "ما تغيّر بعد ردك"))}
          {s.also.map((l) => <p key={l} dir="auto">{l}</p>)}
          {s.why ? <p dir="auto">{s.why}</p> : null}
          {rows.some((r) => r.kind !== "same") ? <div lang="en" dir="ltr"><Changes rows={rows} all={false} say={say} show={show ? { label: say("Show it", "عرض"), go: (p) => show(p.text) } : undefined} /></div> : null}
          {others ? null : <p dir="auto">{s.old.length ? say("Nothing else in it changed.", "لم يتغير فيها شيء آخر.") : say("Nothing in it changed since you answered.", "لم يتغير فيها شيء بعد ردك.")}</p>}
        </section>
        <p dir="auto"><button type="button" className="wp-act wp-go" onClick={whole}>{say("Read the whole text, and comment on it", "قراءة النص كله، وكتابة الملاحظات")}</button></p>
      </div>
    </div>
  );
}
