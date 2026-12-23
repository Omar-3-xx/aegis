"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import type { Rich, RichKind, ToFinish } from "@/lib/rich";
import type { ImportState } from "@/lib/sop-import";
import type { TextSource, TextVersion } from "@/lib/sop-text";
import type { Opened } from "@/lib/sop-writing";
import { showTime } from "@/lib/time";
import { countOf } from "@/lib/words";
import type { PaperPieces } from "@/paper/paper";
import type { ActState } from "@/server/act";
import { asJpeg } from "../picture";
import { sendBackAction } from "../../../app/(app)/documents/actions";
import { useAnswers, type CameBack } from "./answers";
import { Bars } from "./bars";
import { Beside, NARROW, SIDE } from "./cards";
import type { Editor, Seen } from "./editor";
import type { Keeper, Offered, Where } from "./keep";
import type { Spot } from "./marks";
import { Foot, Parts, useAsk, useToast, useWholeWindow } from "./shell";
import "./writing.css";

/**
 * DC-36 to DC-39: a document is written on the pages it is printed on, over the whole window. The text itself is editor.ts
 * and what is kept is keep.ts; here are the bars around the page, the panels beside it, and what the author is told: who
 * writes now, where the last words are, and what is still to finish before it goes for review. DC-41: when its reviewers
 * asked for changes, each comment stands beside its line until it is answered, and the document goes back from here.
 */
export type FormLine = { code: string; title: string; href: string; note: string };
type Panel = "finish" | "file" | "versions" | "check" | "details";
/** A text that came from a file or an earlier version. The save says so, unless its author took it back with Undo. */
type Came = { from: TextSource; before: string; after: string; on: boolean };

/** DC-26: every kind of file the reader takes (src/lib/sop-reader.ts); an older .doc, .xls or .ppt is asked for again. */
const ANY_FILE =
  ".docx,.pdf,.xlsx,.pptx,.txt,.md,.csv,.htm,.html,.jpg,.jpeg,.png,.webp,.gif,.heic,.heif,image/*,application/pdf," +
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet," +
  "application/vnd.openxmlformats-officedocument.presentationml.presentation,text/plain,text/csv,text/html,text/markdown";
const PICTURES = "image/png,image/jpeg,image/gif,image/webp,image/svg+xml,image/bmp";
const LEFT_WAITS = 2500;
const START: Where = { mode: "opening", by: null, words: "none", note: "", ahead: false, saving: false };
const list = (names: string[]) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);

export function WritingPage({ code, title, word, kind, issueId, issueNo, userId, status, opened, pieces, forms, versions: before, answered, reviewedWith, came, importFile, addForm, check, details }: {
  code: string;
  title: string;
  /** The document's name in a sentence: "SOP", "policy", "manual", "report", "appendix". */
  word: string;
  kind: RichKind;
  issueId: number;
  issueNo: string;
  userId: number;
  status: "draft" | "in_review";
  opened: Opened;
  pieces: PaperPieces;
  forms: FormLine[];
  versions: TextVersion[];
  /** Whose answers end when a change is saved under review (DC-31). */
  answered: string[];
  /** The document it goes with, when it is reviewed with another one. */
  reviewedWith: string | null;
  /** The comments its reviewers sent, while they are to be answered. */
  came: CameBack | null;
  importFile: (state: ImportState, form: FormData) => Promise<ImportState>;
  /** Only Document Control adds a form, and only while the document is a Draft. */
  addForm: ((state: ActState, form: FormData) => Promise<ActState>) | null;
  check: ReactNode | null;
  details: ReactNode;
}) {
  const router = useRouter(), home = `/documents/${code}`;
  const layer = useRef<HTMLDivElement>(null), desk = useRef<HTMLDivElement>(null), host = useRef<HTMLDivElement>(null);
  const editor = useRef<Editor | null>(null), keeper = useRef<Keeper | null>(null), brought = useRef<Came | null>(null);
  const pictureFile = useRef<HTMLInputElement>(null), side = useRef<HTMLElement>(null);
  const [seen, setSeen] = useState<Seen | null>(null);
  const [where, setWhere] = useState<Where>(START);
  const [left, setLeft] = useState<{ items: ToFinish[]; words: number }>({ items: [], words: 0 });
  const [offered, setOffered] = useState<Offered | null>(null);
  const [toast, say] = useToast(), [question, ask, askWords] = useAsk();
  const [problem, setProblem] = useState("");
  const [panel, setPanel] = useState<Panel | null>(null), panelOpen = useRef(false);
  panelOpen.current = !!panel;
  const [versions, setVersions] = useState(before);
  const [checks, setChecks] = useState<string[]>([]);
  const [listed, setListed] = useState<string[]>([]);
  const [broken, setBroken] = useState(false);

  const [spots, setSpots] = useState<Spot[]>([]), [sending, setSending] = useState(false);
  const answers = useAnswers(came, (id) => editor.current?.says(id) ?? null, say);
  useWholeWindow(layer);

  const writing = where.mode === "writing", review = status === "in_review";
  const now = useRef(where);
  now.current = where;

  // ── Saving is the author's own act: it makes the next version of the record (DC-19) ──
  const save = useCallback(async (): Promise<boolean> => {
    const k = keeper.current, { mode, saving } = now.current;
    if (!k || saving) return false;
    if (mode !== "writing") {
      say("This text is open for reading here.");
      return false;
    }
    try {
      const r = await k.save(brought.current?.on ? brought.current.from : undefined);
      if (!r) return false;
      brought.current = null;
      setVersions(r.versions);
      setChecks([]);
      setProblem(r.paper);
      say(!r.saved ? "Nothing has changed since the last version." : r.missing.length ? `Version ${r.version} is saved. “To finish” lists what is still to write.` : `Version ${r.version} is saved. Every section is written.`);
      // The control page, the history and the forms are read again from the record.
      router.refresh();
      return true;
    } catch (error) {
      setProblem(error instanceof Error ? error.message : "This could not be saved just now.");
      return false;
    }
  }, [router, say]);
  const saveNow = useRef(save);
  saveNow.current = save;

  // ── The text opens once, in this window ──
  useEffect(() => {
    let gone = false;
    void Promise.all([import("./editor"), import("./keep")]).then(([{ openEditor }, { openKeeper }]) => {
      if (gone) return;
      const e = (editor.current = openEditor(desk.current!, host.current!, {
        code, issueId, pieces, forms: forms.map((f) => f.code), text: opened.text, mayWrite: false,
        sendPicture: (p) => keeper.current!.sendPicture(p), say, ask, listed: (titles) => (setListed(titles), setPanel("details")),
        seen: setSeen, changed: () => keeper.current?.touch(), save: () => void saveNow.current(),
        ...(came ? { notes: { marks: answers.marks, side: () => (panelOpen.current || matchMedia(NARROW).matches ? 0 : SIDE), press: (id: string) => answers.choose(id), spots: setSpots } } : {}),
        settled(items, words) {
          setLeft({ items, words });
          const c = brought.current, text = c && JSON.stringify(e.text());
          if (c && (text === c.before || text === c.after)) c.on = text === c.after;
        },
      }));
      keeper.current = openKeeper({
        code, title, issueId, userId, kind, status, opened, text: e.text, load: (t) => e.load(t), tell: setWhere, say, offer: setOffered,
      });
    }).catch(() => setBroken(true));
    return () => {
      gone = true;
      keeper.current?.close();
      editor.current?.close();
      keeper.current = editor.current = null;
    };
    // The page opens one text: what the server sends later is taken up below, never by opening it again.
  }, []);
  useEffect(() => {
    editor.current?.setWriting(writing);
  }, [writing]);
  const paper = useRef({ pieces, forms });
  useEffect(() => {
    if (JSON.stringify(paper.current) === JSON.stringify({ pieces, forms })) return;
    paper.current = { pieces, forms };
    editor.current?.setPieces(pieces, forms.map((f) => f.code));
  }, [pieces, forms]);

  const { on } = answers;
  useEffect(() => {
    editor.current?.marks(undefined, on);
    if (on && matchMedia(NARROW).matches) editor.current?.toMark(on);
  }, [on]);

  /** Leaves with nothing lost: the last words reach AEGIS first, so the document's page shows them. */
  async function goBack(to = home) {
    if (review && where.ahead && writing && !(await ask({
      title: "Go without saving your change?",
      text: `${code} is under review, so its paper changes only when you save. If you go now, your change stays in this browser and is offered to you here next time.`,
      no: "Stay here", yes: "Go without saving",
    }))) return;
    await Promise.race([keeper.current?.flush(), new Promise((r) => setTimeout(r, LEFT_WAITS))]);
    router.push(to);
  }
  async function changeText(): Promise<boolean> {
    if (answered.length && !(await ask({
      title: "Change the text under review?",
      text: `${list(answered)} already answered about this text. When you save a change, ${answered.length === 1 ? "that answer ends and is" : "those answers end and are"} asked for again, and AEGIS makes the paper again.`,
      no: "Leave it as it is", yes: "Change the text",
    }))) return false;
    keeper.current?.change();
    editor.current?.focus();
    return true;
  }
  async function putBack() {
    if (!offered) return;
    if (where.mode === "review" ? !(await changeText()) : where.mode !== "writing") return where.mode === "review" ? undefined : say("This text is open for reading here. Your words stay in this browser until you can write it.");
    // The words come back as the whole text they were typed in, so what was written since then would leave the page.
    if (left.words && !(await ask({
      title: "Put these words back?",
      text: `The page then reads as it did in this browser on ${showTime(new Date(offered.at).toISOString())}. What was written since then leaves it, and Undo brings that back while this page stays open.`,
      no: "Leave the page as it is", yes: "Put them back",
    }))) return;
    // The page has to be open for writing before a text goes into it.
    editor.current?.setWriting(true);
    try {
      editor.current?.load(offered.text, true);
      keeper.current?.leaveOut();
    } catch {
      say("These words could not be put back.");
    }
  }
  /** Another text takes the place of this one. What is on the page is saved first when nobody saved it, so nothing is ever lost. */
  async function replaceWith(what: string, text: Rich, from: TextSource): Promise<boolean> {
    if (left.words) {
      const n = left.words.toLocaleString("en");
      if (!(await ask({
        title: `Put ${what} in place of this text?`,
        text: where.ahead && versions.length ? `The ${n} words on the page now are saved first, as version ${versions.length + 1}.` : `The ${n} words on the page now leave it. Undo brings them back while this page stays open.`,
        no: "Keep my text", yes: "Replace it",
      }))) return false;
      if (where.ahead && versions.length && !(await save())) return false;
    }
    const e = editor.current!, was = JSON.stringify(e.text());
    e.load(text, true);
    brought.current = { from, before: was, after: JSON.stringify(e.text()), on: true };
    return true;
  }

  /** DC-33, DC-41: back to the same reviewers, saved first. AEGIS makes its paper again on the way. */
  async function sendBack() {
    const { back, others, names } = came!, open = answers.left[0];
    if (open) {
      setPanel(null);
      answers.choose(open);
      editor.current?.toMark(open);
      return say(answers.left.length === 1 ? "This comment is still to answer." : `${countOf(answers.left.length, "comment")} are still to answer. This is one of them.`);
    }
    const rest = others.filter((o) => o.left);
    if (rest.length) return say(`Answer the comments in ${list(rest.map((o) => o.code))} first.`);
    if (where.ahead && !(await save())) return;
    const q = { title: `Send ${code} back to ${names}?`, text: "It goes for review again. They read your answers, and what changed since they answered.", no: "Not yet", yes: "Send it back", go: true };
    const reply = back!.needsReply ? await askWords({ ...q, write: { label: "What you did about the comments on the whole document, or why not", min: 5 } }) : (await ask(q)) ? "" : null;
    if (reply === null) return;
    setSending(true);
    setProblem("");
    try {
      const form = new FormData();
      form.append("reply", reply);
      const r = await sendBackAction(back!.code, back!.issueId, null, form);
      if (r?.ok) return router.push(`/documents/${back!.code}`);
      setProblem(r?.message ?? "It was not sent back. Try again in a moment.");
    } catch {
      setProblem("AEGIS did not answer. Open the document's page to see whether it went back.");
    }
    setSending(false);
  }

  const blocking = left.items.filter((i) => i.blocks).length;
  const open = (p: Panel) => setPanel((is) => (is === p ? null : p));
  useEffect(() => {
    if (panel) side.current?.focus({ preventScroll: true });
  }, [panel]);
  const keys = (e: KeyboardEvent) => {
    if (e.defaultPrevented) return;
    if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === "s") {
      e.preventDefault();
      void save();
    } else if (e.altKey && e.key === "F10") {
      e.preventDefault();
      layer.current?.querySelector<HTMLElement>('.wp-main .wp-b[tabindex="0"]')?.focus();
    }
  };

  /** The comments still to answer in each section. */
  const counts = useMemo(() => {
    const out = new Map<string, number>();
    for (const s of spots) if (answers.left.includes(s.id)) out.set(s.part, (out.get(s.part) ?? 0) + 1);
    return out;
  }, [spots, answers.left.join()]);

  const last = versions.at(-1);
  const words = where.saving ? "Saving…"
    : where.mode === "opening" ? "Opening the text…"
      : where.words === "typing" ? "Keeping your words…"
        : where.words === "browser" || where.words === "offline" || where.words === "signedOut" ? "Kept in this browser"
          : where.ahead ? (review ? "Changed, not saved yet" : "Every word is kept. Not saved as a version yet") : last ? `Version ${last.no} is saved` : "";

  const tab = (p: Panel, label: string, n?: number) => (
    <button type="button" className="wp-act" aria-expanded={panel === p} onClick={() => open(p)}>
      {label}
      {n ? <b> {n}</b> : null}
    </button>
  );
  return (
    <div className="wp" ref={layer} onKeyDown={keys}>
      <header className="wp-top">
        <a className="wp-back" href={home} onClick={(e) => (e.preventDefault(), void goBack())}>
          <span aria-hidden="true">←</span> {code}
        </a>
        <div className="wp-name">
          <h1>{title}</h1>
          <p>
            {came ? <em>Changes asked for, issue {issueNo}</em> : <>Issue {issueNo} · {review ? "In Review" : "Draft"}</>} <span role="status">{words ? `· ${words}` : ""}</span>
          </p>
        </div>
        <nav className="wp-tabs" aria-label="Beside the text">
          {tab("finish", "To finish", blocking)}
          {tab("file", "Read a file")}
          {tab("versions", "Versions", versions.length)}
          {check ? tab("check", "Check") : null}
          {tab("details", "Details")}
        </nav>
        <button type="button" className={came ? "wp-act" : "wp-act wp-go"} disabled={!writing || !where.ahead || where.saving} onClick={() => void save()} title={`Saves the text as version ${versions.length + 1} of the record (Ctrl+S)`}>
          {where.saving ? "Saving…" : "Save"}
        </button>
        {came?.back ? (
          <button type="button" className="wp-act wp-go" disabled={!writing || sending || where.saving} aria-busy={sending} onClick={() => void sendBack()}>
            {sending ? "Sending it back…" : came.names.includes(" and ") ? "Send back to the reviewers" : "Send back to the reviewer"}
          </button>
        ) : null}
      </header>

      <Told where={where} code={code} word={word} review={review} reviewedWith={reviewedWith} keeper={keeper} change={() => void changeText()} />
      {problem ? (
        <div className="wp-told bad" role="alert">
          <p>{problem}</p>
          <button type="button" className="wp-act" onClick={() => setProblem("")}>Hide this</button>
        </div>
      ) : null}
      {offered ? (
        <div className="wp-told" role="status">
          <p>Words you typed here on {showTime(new Date(offered.at).toISOString())} were never saved in AEGIS. This browser still has them.</p>
          <button type="button" className="wp-act wp-go" onClick={() => void putBack()}>Put them back</button>
          <button type="button" className="wp-act" onClick={async () => (await ask({ title: "Leave these words out?", text: "They are taken out of this browser, and AEGIS never had them.", no: "Keep them", yes: "Leave them out" })) && keeper.current?.leaveOut()}>Leave them out</button>
        </div>
      ) : null}

      {came ? (
        <div className="wp-told" role="status">
          <p>
            {answers.left.length ? `${countOf(answers.count, "comment")}. Answer ${answers.count === 1 ? "it" : "each one"}${came.back ? ", then send it back" : ""}.` : answers.count ? "Every comment here is answered." : came.boxes.length ? "The comments are on the whole document. Answer them when you send it back." : "There are no comments on this one."}
            {came.from ? `${where.ahead && !answers.left.length ? " Press Save: it" : " It"} goes back from the page of ${came.from}.` : came.back ? "" : " Document Control sends it back."}
          </p>
          {came.others.length ? (
            <span className="nt-with">
              {came.others.map((o) => (
                <a key={o.code} href={o.href} onClick={(e) => (e.preventDefault(), void goBack(o.href))}>
                  {o.code}
                  {o.left ? <b className="nt-n"><i aria-hidden="true" />{o.left}</b> : null}
                </a>
              ))}
            </span>
          ) : null}
        </div>
      ) : null}

      {writing || where.mode === "opening" ? <Bars kind={kind} seen={seen} editor={() => editor.current} off={!writing} pickPicture={() => pictureFile.current?.click()} /> : null}
      <input
        ref={pictureFile} type="file" accept={PICTURES} multiple hidden aria-label="Choose a picture"
        onChange={(e) => {
          editor.current?.pictures(Array.from(e.target.files ?? []));
          e.target.value = "";
        }}
      />

      <div className="wp-mid">
        <Parts seen={seen} label={`Sections of the ${word}`} go={(no) => editor.current?.goToPart(no)} counts={counts} />
        <div className={came && !panel ? "wp-desk nt-desk" : "wp-desk"} ref={desk}>
          {broken ? <p className="wp-broken" role="alert">The writing page did not open. Check the connection and load the page again: nothing you wrote is lost.</p> : null}
          <div ref={host} />
          {came && !panel ? (
            <Beside desk={desk} head={answers.left.length ? `Comments, ${answers.left.length} left to answer` : "Comments"} cards={answers.cards} spots={spots} on={answers.on} choose={answers.choose} show="Show" hide="Hide" />
          ) : null}
        </div>
        {/* A panel stays as it was while another one is read: a file goes on being read, and a check keeps what it found. */}
        <aside ref={side} tabIndex={-1} className="wp-panel" hidden={!panel} aria-label="Beside the text" onKeyDown={(e) => e.key === "Escape" && !e.defaultPrevented && (setPanel(null), editor.current?.focus())}>
          <button type="button" className="wp-act wp-shut" onClick={() => setPanel(null)}>Close</button>
          <section hidden={panel !== "finish"}>
            <h2>To finish</h2>
            <Finish items={left.items} word={word} go={(pos) => editor.current?.goTo(pos)} />
          </section>
          <section hidden={panel !== "file"}>
            <h2>Read a file</h2>
            <FromFile
              kind={kind} word={word} off={!writing} importFile={importFile} checks={checks}
              put={async (r) => {
                const { asRich, richFrom } = await import("@/lib/rich");
                if (!(await replaceWith(`the text of ${r.file.file}`, r.text.rich ?? asRich(richFrom(r.text, kind, title)), r.file))) return false;
                setChecks(r.checks ?? []);
                setListed(r.forms.map((f) => f.title.replace(/\.$/, "")));
                return true;
              }}
            />
          </section>
          <section hidden={panel !== "versions"}>
            <h2>Versions</h2>
            <p>Each time the text is saved, it stays here as it was. Words not saved yet are kept too, and nobody else sees them as saved.</p>
            {versions.length ? (
              <ol className="wp-list">
                {versions.toReversed().map((v, i) => (
                  <li key={v.no}>
                    <b>Version {v.no}</b>
                    <span>{v.saved_by}, {showTime(v.saved_at)}</span>
                    {i || where.ahead ? (
                      <button
                        type="button" className="wp-act" disabled={!writing}
                        onClick={async () => {
                          try {
                            const text = await keeper.current!.version(v.no);
                            if (await replaceWith(`version ${v.no}`, text, { version: v.no })) say(`Version ${v.no} is on the page. Save makes it the newest version.`);
                          } catch (error) {
                            say(error instanceof Error ? error.message : "That version could not be read.");
                          }
                        }}
                      >
                        Bring it back
                      </button>
                    ) : null}
                  </li>
                ))}
              </ol>
            ) : (
              <p>Nothing is saved yet. Press Save to make the first version.</p>
            )}
          </section>
          {check ? (
            <section hidden={panel !== "check"}>
              <h2>Check the {word}</h2>
              {where.ahead ? <p className="wp-warn">{last ? `It reads version ${last.no}, as last saved. Save first, and it reads your newest words.` : "It reads the text as last saved, and nothing is saved yet. Save first."}</p> : null}
              {check}
            </section>
          ) : null}
          <section hidden={panel !== "details"}>
            <h2>Details</h2>
            <Forms code={code} word={word} forms={forms} listed={listed} addForm={addForm} added={(t) => setListed((l) => l.filter((x) => x !== t))} say={say} />
            {details}
          </section>
        </aside>
      </div>

      <Foot seen={seen} zoom={(by) => editor.current?.zoom(by)}>
        <span>{seen ? `${left.words.toLocaleString("en")} words` : ""}</span>
      </Foot>

      {toast}
      {question}
      <p className="wp-print">This page is where {code} is written, and it is not printed. Its paper is printed from the document&rsquo;s own page, where AEGIS records each copy.</p>
    </div>
  );
}

/** Who writes, and what keeps the author from writing, in one line under the head of the page. */
function Told({ where, code, word, review, reviewedWith, keeper, change }: {
  where: Where; code: string; word: string; review: boolean; reviewedWith: string | null; keeper: { current: Keeper | null }; change: () => void;
}) {
  const { mode, by, words, note } = where;
  const line = (text: ReactNode, buttons?: ReactNode, bad = false) => (
    <div className={bad ? "wp-told bad" : "wp-told"} role={bad ? "alert" : "status"}>
      <p>{text}</p>
      {buttons}
    </div>
  );
  const again = (label: string) => <button type="button" className="wp-act" onClick={() => keeper.current?.again()}>{label}</button>;
  if (words === "signedOut") {
    return line("Your session has ended. What you wrote is kept in this browser. Sign in again in another window, then come back here.", (
      <>
        <a className="wp-act wp-go" href="/sign-in" target="_blank" rel="noopener">Sign in</a>
        {again("I am signed in again")}
      </>
    ), true);
  }
  if (mode === "closed") return line(`${note} ${words === "browser" ? "What you wrote last is kept in this browser." : ""}`, <button type="button" className="wp-act wp-go" onClick={() => location.reload()}>Load the page again</button>, true);
  if (mode === "reading" && by) {
    if (by.mine) return line(`You are writing this ${word} in another window. Here you can read it.`, <button type="button" className="wp-act wp-go" onClick={() => void keeper.current?.take()}>Write here instead</button>);
    return line(
      by.silent ? `${by.name} has this ${word} open, and has typed nothing since ${showTime(by.seen)}. You can go on writing it: AEGIS records that you did, and keeps every word.` : `${by.name} is writing this ${word} now. You can read it here, and write once ${by.name} closes it.`,
      by.silent ? <button type="button" className="wp-act wp-go" onClick={() => void keeper.current?.take()}>Go on writing it</button> : again("Is it free now?"),
    );
  }
  if (mode === "reading") return line("AEGIS did not answer, so the text is open for reading. Writing opens by itself when AEGIS answers.", again("Try now"), true);
  if (words === "offline") return line("There is no connection to AEGIS. Go on writing: your words are kept in this browser, and go to AEGIS when the connection is back.", again("Try now"), true);
  if (words === "refused") return line(note, undefined, true);
  if (mode === "review") return line(`${code} is under review${reviewedWith ? ` with ${reviewedWith}` : ""}. You can read it here.`, <button type="button" className="wp-act wp-go" onClick={change}>Change the text</button>);
  if (review && mode === "writing") return line("You are changing a text under review. When you save, AEGIS makes its paper again, and whoever had answered is asked again.");
  return null;
}

/** DC-39: what is not finished, each with its place. The ones that keep it from going for review come first. */
function Finish({ items, word, go }: { items: ToFinish[]; word: string; go: (pos: number) => void }) {
  if (!items.length) return <p>Nothing is missing. Save it, then send it for review from the document&rsquo;s page.</p>;
  const lines = (some: ToFinish[]) => (
    <ul className="wp-list go">
      {some.map((i, k) => (
        <li key={`${i.pos}-${k}`}>
          <button type="button" onClick={() => go(i.pos)}>
            <b>{i.where}</b>
            <span>{i.say}</span>
          </button>
        </li>
      ))}
    </ul>
  );
  const must = items.filter((i) => i.blocks), may = items.filter((i) => !i.blocks);
  return (
    <>
      {must.length ? (
        <>
          <p>The {word} cannot go for review until {must.length === 1 ? "this is" : "these are"} finished. Press one to go to it.</p>
          {lines(must)}
        </>
      ) : null}
      {may.length ? (
        <>
          <p>{must.length ? "Look at these too. They do not hold it back." : "Nothing holds it back. Look at these before you send it."}</p>
          {lines(may)}
        </>
      ) : null}
    </>
  );
}

/** DC-23 and DC-26: the text read from a file goes on the page to be checked. Nothing is saved until its author saves it. */
function FromFile({ kind, word, off, importFile, checks, put }: {
  kind: RichKind; word: string; off: boolean; importFile: (state: ImportState, form: FormData) => Promise<ImportState>; checks: string[]; put: (r: NonNullable<NonNullable<ImportState>["read"]>) => Promise<boolean>;
}) {
  const [file, setFile] = useState<File | null>(null), [busy, setBusy] = useState(false), [said, setSaid] = useState<{ ok: boolean; text: string } | null>(null);
  const box = useRef<HTMLInputElement>(null);
  async function read() {
    if (!file) return;
    setBusy(true);
    setSaid(null);
    try {
      const form = new FormData();
      form.append("sourceFile", file);
      const r = await importFile(null, form);
      if (!r?.ok || !r.read) return setSaid({ ok: false, text: r?.message ?? "The file could not be read." });
      if (!(await put(r.read))) return setSaid({ ok: true, text: "The file was read, and your own text stays on the page." });
      setSaid({ ok: true, text: r.message });
      setFile(null);
      if (box.current) box.current.value = "";
    } catch {
      setSaid({ ok: false, text: "The file could not be read just now. Check the connection and try again." });
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <p>
        {kind === "SOP"
          ? "A Word file in Quality's template is read by AEGIS itself, word for word. Any other file (a PDF, a scan or a photograph, Excel, PowerPoint, another Word layout) is placed in the sections by Claude, and AEGIS lists what to check against the file."
          : kind === "Form"
            ? "A Word file is read by AEGIS itself: its words, its tables with their widths and the height of their rows, its boxes to tick and its spaces to write in. Any other file (a PDF, a scan or a photograph, Excel, PowerPoint) is read by Claude, and AEGIS lists what to check against the file."
            : `Any file (Word, a PDF, a scan or a photograph, Excel, PowerPoint) is read by Claude, which keeps the ${word}'s own sections in their order. AEGIS lists what to check against the file.`}
      </p>
      <p>Pictures do not come this way. To bring them too, open the file in Word, copy it all and paste it on the page.</p>
      <label className="wp-field">
        <span>The {word} as a file</span>
        <input
          ref={box} type="file" accept={ANY_FILE} disabled={off || busy}
          onChange={async (e) => {
            const chosen = e.target.files?.[0];
            setSaid(null);
            setFile(null);
            if (!chosen) return;
            const made = await asJpeg(chosen);
            if (typeof made === "string") setSaid({ ok: false, text: made });
            else setFile(made);
          }}
        />
      </label>
      <button type="button" className="wp-act wp-go" disabled={off || busy || !file} aria-busy={busy} onClick={() => void read()}>{busy ? "Reading the file…" : "Read the file"}</button>
      {busy ? <p>A PDF or a picture takes a minute or two. You can go on reading here.</p> : null}
      {said ? <p className={said.ok ? "wp-said" : "wp-said bad"} role={said.ok ? "status" : "alert"}>{said.text}</p> : null}
      {checks.length ? (
        <>
          <h3>Check against the file</h3>
          <ul className="wp-list">{checks.map((c) => <li key={c}>{c}</li>)}</ul>
        </>
      ) : null}
    </>
  );
}

/** DC-21: the forms of the document. AEGIS prints their list; Document Control adds one by its title, and it gets its code. */
function Forms({ code, word, forms, listed, addForm, added, say }: {
  code: string; word: string; forms: FormLine[]; listed: string[]; addForm: ((state: ActState, form: FormData) => Promise<ActState>) | null; added: (title: string) => void; say: (text: string) => void;
}) {
  const [title, setTitle] = useState(""), [busy, setBusy] = useState(false), [bad, setBad] = useState("");
  async function add(t: string) {
    setBusy(true);
    setBad("");
    try {
      const form = new FormData();
      form.append("formTitle", t);
      const r = await addForm!(null, form);
      if (!r?.ok) return setBad(r?.message ?? "The form was not added.");
      added(t);
      setTitle((was) => (was === t ? "" : was));
      say(r.message);
    } catch {
      setBad("The form was not added: AEGIS did not answer. Try again in a moment.");
    } finally {
      setBusy(false);
    }
  }
  if (!forms.length && !addForm && !listed.length) return null;
  return (
    <>
      <h3>Forms</h3>
      {forms.length ? (
        <ul className="wp-list">
          {forms.map((f) => (
            <li key={f.code}>
              <b>{f.code}</b>
              <span>{f.title}</span>
              <Link href={f.href} target="_blank">{f.note}</Link>
            </li>
          ))}
        </ul>
      ) : (
        <p>{code} has no forms yet.</p>
      )}
      {listed.length ? (
        <>
          <p>{addForm ? `What you brought in lists ${listed.length === 1 ? "this form" : "these forms"}. Add each one, so it gets its own code.` : `What you brought in lists ${listed.length === 1 ? "this form" : "these forms"}. Document Control adds each one, so it gets its own code.`}</p>
          <ul className="wp-list">
            {listed.map((t) => (
              <li key={t}>
                <span>{t}</span>
                {addForm ? <button type="button" className="wp-act" disabled={busy} onClick={() => void add(t)}>Add it</button> : null}
              </li>
            ))}
          </ul>
        </>
      ) : null}
      {addForm ? (
        <form className="wp-one" onSubmit={(e) => (e.preventDefault(), void add(title.trim()))}>
          <label className="wp-field">
            <span>Add a form by its title</span>
            <input type="text" value={title} minLength={3} required onChange={(e) => setTitle(e.target.value)} />
          </label>
          <button type="submit" className="wp-act" disabled={busy || title.trim().length < 3}>{busy ? "Adding…" : `Add it to the ${word}`}</button>
        </form>
      ) : null}
      {bad ? <p className="wp-said bad" role="alert">{bad}</p> : null}
    </>
  );
}
