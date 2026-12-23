"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { inside, sayIn, type Lang, type Say } from "@/lib/arabic";
import { harmWord } from "@/lib/harm-words";
import type { AddState, SendState } from "../../app/(app)/report/actions";
import { printable } from "./picture";

/** What is kept on the device until the report is sent. Who was hurt, whom to call and the photo are never among it. */
type Kept = { draft: string; words: string; harm: Harm | ""; product: string; batch: string; none: boolean; day: string; place: string };
type Harm = "no" | "yes" | "unsure";
const KEY = "aegis.report.";
/** Words nobody sent are taken off the device after this long, whoever wrote them. */
const KEEP_MS = 3 * 24 * 3_600_000;

/** The browser's own name for one report, so that a poor line never sends it twice. */
const newDraft = () => [...crypto.getRandomValues(new Uint8Array(12))].map((b) => b.toString(16).padStart(2, "0")).join("");
const fresh = (): Kept => ({ draft: newDraft(), words: "", harm: "", product: "", batch: "", none: false, day: "", place: "" });
const clockNow = () => new Date().toLocaleTimeString("en-GB", { timeZone: "Africa/Cairo", hour: "2-digit", minute: "2-digit" });

/** The words this person left here; every report left for too long is cleared on the way. */
function take(me: number): Kept | null {
  let mine: Kept | null = null;
  try {
    for (const key of Object.keys(localStorage).filter((k) => k.startsWith(KEY))) {
      const kept = JSON.parse(localStorage.getItem(key) ?? "null") as { at?: number; is?: Kept } | null;
      if (!kept?.at || !kept.is || Date.now() - kept.at > KEEP_MS) localStorage.removeItem(key);
      else if (key === `${KEY}${me}`) mine = { ...fresh(), ...kept.is };
    }
  } catch {
    // A browser that keeps nothing for a page still sends the report.
  }
  return mine;
}
function leave(me: number, is: Kept | null): boolean {
  try {
    if (is) localStorage.setItem(`${KEY}${me}`, JSON.stringify({ at: Date.now(), is }));
    else localStorage.removeItem(`${KEY}${me}`);
    return true;
  } catch {
    return false;
  }
}

function Question({ no, title, hint, miss, children }: { no: number; title: string; hint?: string; miss?: string; children: ReactNode }) {
  return (
    <section className={miss ? "qq bad" : "qq"} id={`q${no}`}>
      <span className="no" aria-hidden="true">
        {no}
      </span>
      <div>
        <h2>{title}</h2>
        {hint ? <p className="h">{hint}</p> : null}
        {children}
        {miss ? (
          <p className="miss" role="alert">
            {miss}
          </p>
        ) : null}
      </div>
    </section>
  );
}

/** One photo of what they saw, made small enough for a phone's line before it is sent. */
function Photo({ say, file, onChange }: { say: Say; file: File | null; onChange: (file: File | null) => void }) {
  const box = useRef<HTMLInputElement>(null);
  const [shown, setShown] = useState("");
  const [refused, setRefused] = useState(false);
  useEffect(() => {
    if (!file) return setShown("");
    const at = URL.createObjectURL(file);
    setShown(at);
    return () => URL.revokeObjectURL(at);
  }, [file]);
  async function chosen(picked: File | undefined) {
    if (!picked) return;
    try {
      const { blob } = await printable(picked);
      onChange(new File([blob], `${picked.name.replace(/\.[^.]+$/, "") || "photo"}${blob.type === "image/png" ? ".png" : ".jpg"}`, { type: blob.type }));
      setRefused(false);
    } catch {
      setRefused(true);
    } finally {
      if (box.current) box.current.value = "";
    }
  }
  return (
    <div className="photo">
      {file && shown ? (
        <>
          <img src={shown} alt={say("The photo you added", "الصورة التي أضفتها")} />
          <p className="small">
            {say("One photo added.", "تمت إضافة صورة.")}
            <br />
            <button type="button" className="lnk" onClick={() => onChange(null)}>
              {say("Take it out", "إزالتها")}
            </button>
          </p>
        </>
      ) : (
        <>
          <label className="btn ghost small">
            {say("Add a photo", "إضافة صورة")}
            <input ref={box} type="file" accept="image/*" className="unseen" onChange={(e) => chosen(e.target.files?.[0])} />
          </label>
          <span className="small muted">{say("Of the pack or the place, never of a patient.", "للعبوة أو المكان، وليس لأي مريض.")}</span>
        </>
      )}
      {refused ? (
        <p className="miss" role="alert">
          {say("This photo could not be opened here. Take it again, or send the report without it.", "لم تُفتح هذه الصورة هنا. التقطها مرة أخرى، أو أرسل البلاغ بدونها.")}
        </p>
      ) : null}
    </div>
  );
}

/** RP-02: a word that can mean harm, while the answer is no: asked once, before it is sent. */
function StillNo({ say, word, onYes, onNo }: { say: Say; word: string; onYes: () => void; onNo: () => void }) {
  const here = useRef<HTMLDivElement>(null);
  useEffect(() => {
    here.current?.scrollIntoView({ block: "center" });
  }, []);
  return (
    <div className="again" role="alert" ref={here}>
      <p>
        <b>
          {say("You wrote “", "كتبت «")}
          <bdi>{word}</bdi>
          {say("”.", "».")}
        </b>{" "}
        {say("That can be a sign of harm. Is the answer still no?", "قد يكون هذا ضررًا. هل الإجابة ما زالت لا؟")}
      </p>
      <div className="acts">
        <button type="button" className="btn" onClick={onYes}>
          {say("Change it to yes", "تغييرها إلى نعم")}
        </button>
        <button type="button" className="btn ghost" onClick={onNo}>
          {say("Still no", "ما زالت لا")}
        </button>
      </div>
    </div>
  );
}

/** A report is never changed once it is sent, so Enter goes on to the next box: only the button sends it. */
function onward(e: KeyboardEvent<HTMLFormElement>) {
  const at = e.target;
  if (e.key !== "Enter" || !(at instanceof HTMLInputElement)) return;
  e.preventDefault();
  const stops = [...e.currentTarget.querySelectorAll<HTMLElement>("input:not([type=file]):not([type=radio]), .send button")];
  stops[stops.indexOf(at) + 1]?.focus();
}

const CUT = { en: "The line was cut, so it may not have arrived. Your words are still here. Press the button again: it is kept once.", ar: "انقطع الاتصال، وقد لا يكون كلامك وصل. كلامك ما زال هنا. اضغط الزر مرة أخرى، ولن يُحفظ مرتين." };

/**
 * RP-01: four short questions, in the language of the person. Nobody is asked what kind of problem it is. What they write is
 * kept on their device until it is sent, and a report that is sent twice on a poor line is one report.
 */
export function ReportForm({ lang, me, today, products, send }: { lang: Lang; me: number; today: string; products: string[]; send: (form: FormData) => Promise<SendState> }) {
  const say = sayIn(lang);
  const router = useRouter();
  const [d, setD] = useState<Kept | null>(null);
  const [who, setWho] = useState("");
  const [phone, setPhone] = useState("");
  const [photo, setPhoto] = useState<File | null>(null);
  const [otherDay, setOtherDay] = useState(false);
  const [kept, setKept] = useState("");
  const [miss, setMiss] = useState<Partial<Record<1 | 2 | 3 | 4, string>>>({});
  const [ask, setAsk] = useState("");
  const [still, setStill] = useState("");
  const [same, setSame] = useState("");
  const [said, setSaid] = useState<ReactNode>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const was = take(me);
    setD(was ?? fresh());
    if (was?.day) setOtherDay(true);
  }, [me]);

  // What is missing is said where they look: on a phone a question is longer than the screen.
  useEffect(() => {
    document.querySelector(".qq.bad > div > .miss")?.scrollIntoView({ block: "center" });
  }, [miss]);

  // Kept a moment after the last key, and at once when the page is left.
  useEffect(() => {
    if (!d || !(d.words || d.product || d.batch || d.place || d.harm)) return;
    const now = () => setKept(leave(me, d) ? clockNow() : "");
    const soon = setTimeout(now, 600);
    const left = () => leave(me, d);
    window.addEventListener("pagehide", left);
    return () => {
      clearTimeout(soon);
      window.removeEventListener("pagehide", left);
    };
  }, [d, me]);

  if (!d) return <p className="muted">{say("One moment.", "لحظة واحدة.")}</p>;
  const set = (more: Partial<Kept>) => {
    setD({ ...d, ...more });
    setMiss({});
    setAsk("");
    setSame("");
    setSaid(null);
  };
  const hurt = d.harm === "yes" || d.harm === "unsure";

  async function go(more: { harm?: Harm; sure?: boolean; again?: boolean } = {}) {
    if (!d || busy) return;
    const harm = more.harm ?? d.harm;
    const missing: typeof miss = {};
    if (d.words.trim().length < 5) missing[1] = say("Say in a few words what you saw or heard.", "اكتب في كلمات قليلة ماذا رأيت أو سمعت.");
    if (!harm) missing[2] = say("Choose one of the three.", "اختر إجابة من الثلاثة.");
    if (harm === "no" && !d.none && !d.product.trim()) missing[3] = say("Name the product, or tick that it is not about one.", "اكتب اسم المنتج، أو حدّد أن الأمر لا يخص منتجًا.");
    if (d.day && d.day > today) missing[4] = say("That day has not come yet.", "هذا اليوم لم يأتِ بعد.");
    setSame("");
    setSaid(null);
    // Harm is asked about before the product: a yes needs no product. Whoever said no again is not asked twice about the same words.
    const word = harm === "no" && !missing[1] && !more.sure && !more.again && still !== d.words ? harmWord(d.words) : "";
    setMiss(word ? {} : missing);
    setAsk(word);
    if (word || Object.keys(missing).length) return;
    const form = new FormData();
    const put = (name: string, value: string | boolean) => form.set(name, typeof value === "boolean" ? (value ? "1" : "") : value);
    Object.entries({ draft: d.draft, words: d.words, harm, sure: harm === "no" && !!harmWord(d.words), again: !!more.again, who, phone, product: d.product, batch: d.batch, noProduct: d.none, happenedOn: d.day || today, place: d.place }).forEach(([k, v]) => put(k, v));
    if (photo) form.set("photo", photo);
    setBusy(true);
    try {
      const answer = await send(form);
      if (answer.kind === "sent") {
        leave(me, null);
        return router.replace(`/report/${answer.number}?sent=1`);
      }
      if (answer.kind === "ask") setAsk(answer.word);
      else if (answer.kind === "same") setSame(answer.number);
      else if (answer.kind === "signin") {
        setSaid(
          <>
            {say("Your session has ended. Your words are kept on this device. ", "انتهت جلستك. كلامك محفوظ على هذا الجهاز. ")}
            <a href="/sign-in">{say("Sign in again", "سجّل الدخول مرة أخرى")}</a>
          </>,
        );
      } else if (answer.kind === "error") setSaid(answer.message);
    } catch {
      setSaid(say(CUT.en, CUT.ar));
    }
    setBusy(false);
  }

  const harms: [Harm, string][] = [["no", say("No", "لا")], ["yes", say("Yes", "نعم")], ["unsure", say("I am not sure", "لا أعرف")]];
  return (
    <form
      className="ask"
      onSubmit={(e) => {
        e.preventDefault();
        go();
      }}
      onKeyDown={onward}
    >
      <fieldset className="plain" disabled={busy}>
        <div className="qs">
          <Question no={1} title={say("What did you see or hear?", "ماذا رأيت أو سمعت؟")} miss={miss[1]}>
            <textarea
              value={d.words} rows={4} maxLength={4000} dir="auto" aria-label={say("What did you see or hear?", "ماذا رأيت أو سمعت؟")} onChange={(e) => set({ words: e.target.value })}
              placeholder={say("Such as: the pharmacist showed me a blister, one tablet has changed colour", "مثال: الصيدلي أراني شريطًا، ولون قرص منه متغيّر")}
            />
            <Photo say={say} file={photo} onChange={setPhoto} />
          </Question>
          <Question no={2} title={say("Was anyone unwell or hurt?", "هل تعب أحد أو أصابه ضرر؟")} miss={miss[2]}>
            <div className="pick three" role="radiogroup" aria-label={say("Was anyone unwell or hurt?", "هل تعب أحد أو أصابه ضرر؟")}>
              {harms.map(([value, label]) => (
                <label key={value}>
                  <input type="radio" name="harm" value={value} checked={d.harm === value} onChange={() => set({ harm: value })} />
                  {label}
                </label>
              ))}
            </div>
            {hurt ? (
              <div className="red">
                <p>
                  <b>{say("This goes to Pharmacovigilance the moment you send it.", "يصل هذا إلى اليقظة الدوائية لحظة الإرسال.")}</b>
                </p>
                <div className="row">
                  <label className="fld">
                    <span>{say("Who? No name needed", "مَن؟ بدون اسم")}</span>
                    <input type="text" enterKeyHint="next" value={who} maxLength={300} dir="auto" autoComplete="off" placeholder={say("A woman, about 40", "سيدة، حوالي 40 سنة")} onChange={(e) => setWho(e.target.value)} />
                  </label>
                  <label className="fld">
                    <span>{say("A number we can call", "رقم نتصل به")}</span>
                    <input type="tel" enterKeyHint="next" value={phone} maxLength={60} autoComplete="off" placeholder={say("The pharmacist, or the doctor", "الصيدلي أو الطبيب")} onChange={(e) => setPhone(e.target.value)} />
                  </label>
                </div>
              </div>
            ) : null}
          </Question>
          <Question no={3} title={say("Which product?", "أي منتج؟")} miss={miss[3]}>
            {d.none ? null : (
              <div className="row">
                <label className="fld">
                  <span>{say("Product", "المنتج")}</span>
                  <input type="text" enterKeyHint="next" list="report-products" value={d.product} maxLength={200} dir="auto" autoComplete="off" onChange={(e) => set({ product: e.target.value })} />
                  <datalist id="report-products">
                    {products.map((p) => (
                      <option key={p} value={p} />
                    ))}
                  </datalist>
                </label>
                <label className="fld">
                  <span>{say("Batch, printed on the pack", "رقم التشغيلة، مطبوع على العبوة")}</span>
                  <input type="text" enterKeyHint="next" value={d.batch} maxLength={120} dir="ltr" autoComplete="off" autoCapitalize="characters" onChange={(e) => set({ batch: e.target.value })} />
                  <small>{say("Leave it empty if you do not have it.", "اتركه فارغًا إن لم يكن معك.")}</small>
                </label>
              </div>
            )}
            <label className="tick">
              <input type="checkbox" checked={d.none} onChange={(e) => set({ none: e.target.checked })} />
              {say("It is not about a product", "الأمر لا يخص منتجًا")}
            </label>
          </Question>
          <Question no={4} title={say("When and where?", "متى وأين؟")} miss={miss[4]}>
            <div className="row">
              {otherDay ? (
                <label className="fld">
                  <span>{say("The day it happened", "يوم حدوثه")}</span>
                  <input type="date" value={d.day || today} max={today} onChange={(e) => set({ day: e.target.value })} />
                </label>
              ) : (
                <p className="fld">
                  <span>{say("The day it happened", "يوم حدوثه")}</span>
                  <span className="as">
                    {say("Today.", "اليوم.")}{" "}
                    <button type="button" className="lnk" onClick={() => setOtherDay(true)}>
                      {say("Another day", "يوم آخر")}
                    </button>
                  </span>
                </p>
              )}
              <label className="fld">
                <span>{say("The place", "المكان")}</span>
                <input type="text" enterKeyHint="next" value={d.place} maxLength={200} dir="auto" placeholder={say("A pharmacy in Mansoura, or the store", "صيدلية في المنصورة، أو المخزن")} onChange={(e) => set({ place: e.target.value })} />
              </label>
            </div>
          </Question>
        </div>
        {ask ? <StillNo say={say} word={ask} onYes={() => (set({ harm: "yes" }), document.getElementById("q2")?.scrollIntoView({ block: "center" }))} onNo={() => (setStill(d.words), go({ sure: true }))} /> : null}
        {same ? (
          <div className="again" role="alert">
            <p>
              <b>{say("You already sent these words.", "أرسلت هذا الكلام من قبل.")}</b> {say("They are in", "هو في البلاغ")}{" "}
              <bdi className="nobr">{same}</bdi>. {say("Did it happen again?", "هل حدث مرة أخرى؟")}
            </p>
            <div className="acts">
              <button type="button" className="btn" onClick={() => go({ sure: true, again: true })}>
                {say("Yes, it happened again", "نعم، حدث مرة أخرى")}
              </button>
              <Link className="btn ghost" href={`/report/${same}`} onClick={() => leave(me, null)}>
                {say("No. Open the first one", "لا، افتح البلاغ الأول")}
              </Link>
            </div>
          </div>
        ) : null}
        {said ? (
          <p className="msg err" role="alert">
            {said}
          </p>
        ) : null}
        <p className="kept" aria-live="polite">
          {kept ? say(`Your words are kept on this device, ${kept}`, `كلامك محفوظ على هذا الجهاز، ${inside(kept)}`) : ""}
        </p>
        <div className="send">
          <button className="btn" type="submit" aria-busy={busy}>
            {busy ? say("Sending…", "جارٍ الإرسال…") : say("Send it", "إرسال")}
          </button>
          <p className="aft">{say("You get a number at once. Quality reads it the same working day, and you see the answer on your Home.", "ستحصل على رقم فورًا. الجودة تقرؤه في يوم العمل نفسه، والرد يظهر في صفحتك الرئيسية.")}</p>
        </div>
      </fieldset>
    </form>
  );
}

/** RP-03: what they remembered later. The report stays as it was sent, and this stands under it with its time. */
export function AddForm({ lang, number, add }: { lang: Lang; number: string; add: (form: FormData) => Promise<AddState> }) {
  const say = sayIn(lang);
  const router = useRouter();
  const [words, setWords] = useState("");
  const [harm, setHarm] = useState(false);
  const [photo, setPhoto] = useState<File | null>(null);
  const [ask, setAsk] = useState("");
  const [said, setSaid] = useState<ReactNode>("");
  const [busy, setBusy] = useState(false);

  async function go(more: { harm?: boolean; sure?: boolean } = {}) {
    if (busy) return;
    setSaid("");
    if (words.trim().length < 2) return setSaid(say("Write what you want to add.", "اكتب ما تريد إضافته."));
    const hurt = more.harm ?? harm;
    const word = !hurt && !more.sure ? harmWord(words) : "";
    if (word) return setAsk(word);
    setAsk("");
    const form = new FormData();
    form.set("words", words);
    if (hurt) form.set("harm", "1");
    if (!hurt && harmWord(words)) form.set("sure", "1");
    if (photo) form.set("photo", photo);
    setBusy(true);
    try {
      const answer = await add(form);
      if (answer.kind === "added") return router.replace(`/report/${number}`);
      if (answer.kind === "ask") setAsk(answer.word);
      else if (answer.kind === "signin") {
        // What they wrote stands on this page only, so they sign in on another one.
        setSaid(
          <>
            {say("Your session has ended. Your words are still here. Sign in on the page that opens, come back to this one, and press the button again. ", "انتهت جلستك. كلامك ما زال هنا. سجّل الدخول في الصفحة التي ستُفتح، ثم ارجع إلى هذه الصفحة واضغط الزر مرة أخرى. ")}
            <a href="/sign-in" target="_blank" rel="noopener">{say("Sign in again", "سجّل الدخول مرة أخرى")}</a>
          </>,
        );
      } else setSaid(answer.message);
    } catch {
      setSaid(say(CUT.en, CUT.ar));
    }
    setBusy(false);
  }

  return (
    <form
      className="ask"
      onSubmit={(e) => {
        e.preventDefault();
        go();
      }}
    >
      <fieldset className="plain" disabled={busy}>
        <label className="fld" style={{ marginTop: 20 }}>
          <span>{say("What do you want to add?", "ماذا تريد أن تضيف؟")}</span>
          <textarea value={words} rows={4} maxLength={4000} dir="auto" onChange={(e) => (setWords(e.target.value), setAsk(""))} />
        </label>
        <Photo say={say} file={photo} onChange={setPhoto} />
        <label className="tick">
          <input type="checkbox" checked={harm} onChange={(e) => (setHarm(e.target.checked), setAsk(""))} />
          {say("Somebody was unwell or hurt", "تعب أحد أو أصابه ضرر")}
        </label>
        {harm ? (
          <div className="red">
            <p>
              <b>{say("This goes to Pharmacovigilance the moment you send it.", "يصل هذا إلى اليقظة الدوائية لحظة الإرسال.")}</b>
            </p>
          </div>
        ) : null}
        {ask ? <StillNo say={say} word={ask} onYes={() => (setHarm(true), setAsk(""))} onNo={() => go({ sure: true })} /> : null}
        {said ? (
          <p className="msg err" role="alert">
            {said}
          </p>
        ) : null}
        <div className="send">
          <button className="btn" type="submit" aria-busy={busy}>
            {busy ? say("Sending…", "جارٍ الإرسال…") : say("Add it", "إضافة")}
          </button>
          <Link href={`/report/${number}`}>{say("Back to the report", "العودة إلى البلاغ")}</Link>
        </div>
      </fieldset>
    </form>
  );
}
