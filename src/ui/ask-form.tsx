"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { sayIn, type Lang } from "@/lib/arabic";
import { nearTitles, type Titled } from "@/lib/near-titles";
import type { AskState } from "../../app/(app)/documents/requests/actions";
import { Question } from "./question";

export type AskKind = "new" | "change" | "cancel";
/** "Everyone", as the domain keeps it (sop-requests.ts). */
const EVERYONE = "*";

/**
 * DC-44: a new SOP, a change to one or its cancellation, asked for in three questions at most. While the title is typed, the
 * documents near it are shown: one of them may only need a change, and the same words go there with one press.
 */
export function AskForm({ lang, start, about, heads, mayNew, titles, inUse, departments, send }: {
  lang: Lang; start: AskKind; about: string;
  /** The head of the page for each of the three, and whether they may ask for a new one. */
  heads: Record<AskKind, ReactNode>; mayNew: boolean;
  /** What a new title is read against, and the documents in use that may be changed. */
  titles: Titled[]; inUse: Titled[];
  departments: string[]; send: (form: FormData) => Promise<AskState>;
}) {
  const say = sayIn(lang);
  const router = useRouter();
  const [kind, setKind] = useState(start);
  const [code, setCode] = useState(about);
  const [title, setTitle] = useState("");
  const [why, setWhy] = useState("");
  const [who, setWho] = useState<string[]>([]);
  const [soon, setSoon] = useState<"" | "normal" | "urgent">("");
  const [none, setNone] = useState("");
  const [miss, setMiss] = useState<Partial<Record<1 | 2 | 3, string>>>({});
  const [said, setSaid] = useState<ReactNode>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    document.querySelector(".qq.bad > div > .miss")?.scrollIntoView({ block: "center" });
  }, [miss]);

  const doc = inUse.find((d) => d.code === code);
  const near = kind === "new" ? nearTitles(title, titles) : [];
  const nearKey = near.map((d) => d.code).join(" ");
  // The answer holds for the documents they were shown: another title is read again.
  const answered = !near.length || none === nearKey;
  const clear = () => (setMiss({}), setSaid(null));
  const everyone = who.includes(EVERYONE);
  const tick = (name: string, on: boolean) => (clear(), setWho(name === EVERYONE ? (on ? [EVERYONE] : []) : on ? [...who.filter((w) => w !== EVERYONE), name] : who.filter((w) => w !== name)));

  async function go() {
    if (busy) return;
    const missing: typeof miss = {};
    if (kind === "new" && title.trim().length < 3) missing[1] = say("Say in a few words what it is about.", "اكتب الموضوع في كلمات قليلة.");
    else if (kind !== "new" && !doc) missing[1] = say("Choose the document.", "اختر الوثيقة.");
    else if (why.trim().length < 5) missing[1] = kind === "cancel" ? say("Say why it is no longer needed.", "اكتب لماذا لم نعد نحتاجها.") : kind === "change" ? say("Say what should change, and why.", "اكتب ما الذي يتغيّر، ولماذا.") : say("Say what goes wrong today without it.", "اكتب المشكلة التي تحدث اليوم بدونه.");
    else if (!answered) missing[1] = say("Look at the documents near it first. Does one of them cover it?", "انظر أولًا إلى الوثائق القريبة. هل تكفي واحدة منها؟");
    if (kind === "new" && !who.length) missing[2] = say("Choose at least one department.", "اختر قسمًا واحدًا على الأقل.");
    if (kind !== "cancel" && !soon) missing[kind === "new" ? 3 : 2] = say("Choose one of the two.", "اختر واحدة من الاثنتين.");
    setMiss(missing);
    setSaid(null);
    if (Object.keys(missing).length) return;
    const form = new FormData();
    Object.entries({ kind, title, code: kind === "new" ? "" : code, why, soon: soon || "normal", none: answered && near.length ? "1" : "" }).forEach(([name, value]) => form.set(name, value));
    if (kind === "new") who.forEach((w) => form.append("who", w));
    near.forEach((d) => form.append("shown", d.code));
    setBusy(true);
    try {
      const answer = await send(form);
      if (answer.kind === "sent") return router.replace(`/documents/requests/${answer.number}?sent=1`);
      setSaid(
        answer.kind === "error" ? answer.message : (
          <>
            {say("Your session has ended. Your words are still here. Sign in on the page that opens, come back to this one, and press the button again. ", "انتهت جلستك. كلامك ما زال هنا. سجّل الدخول في الصفحة التي تُفتح، ثم ارجع واضغط الزر مرة أخرى. ")}
            <a href="/sign-in" target="_blank" rel="noopener">
              {say("Sign in again", "تسجيل الدخول")}
            </a>
          </>
        ),
      );
    } catch {
      setSaid(say("The line was cut, so it may not have arrived. Your words are still here. Look at your Home first, then press the button again.", "انقطع الاتصال، وقد لا يكون الطلب وصل. كلامك ما زال هنا. انظر إلى الصفحة الرئيسية أولًا، ثم اضغط الزر مرة أخرى."));
    }
    setBusy(false);
  }

  const whyBox = (label: string, hint?: string) => (
    <label className="fld">
      <span>{label}</span>
      <textarea value={why} rows={3} maxLength={2000} dir={why ? "auto" : undefined} onChange={(e) => (clear(), setWhy(e.target.value))} />
      {hint ? <small>{hint}</small> : null}
    </label>
  );
  const which = (
    <label className="fld">
      <span>{say("The document", "الوثيقة")}</span>
      <select value={code} onChange={(e) => (clear(), setCode(e.target.value))}>
        <option value="">{say("Choose", "اختر")}</option>
        {inUse.map((d) => (
          <option key={d.code} value={d.code}>
            {d.code} · {d.title}
          </option>
        ))}
      </select>
    </label>
  );
  const howSoon = (no: 2 | 3) => (
    <Question no={no} title={say("How soon?", "متى نحتاجه؟")} miss={miss[no]}>
      <div className="pick" role="radiogroup" aria-label={say("How soon?", "متى نحتاجه؟")}>
        {([["normal", say("In the usual order", "بالترتيب المعتاد"), ""], ["urgent", say("Someone is waiting for it", "جهة تنتظره"), say("The Authority, or an inspection", "الهيئة، أو تفتيش")]] as const).map(([value, name, means]) => (
          <label key={value}>
            <input type="radio" name="soon" value={value} checked={soon === value} onChange={() => (clear(), setSoon(value))} />
            {name}
            {means ? <small>{means}</small> : null}
          </label>
        ))}
      </div>
    </Question>
  );

  const turn = (to: AskKind, which: string) => (clear(), setKind(to), setCode(which), window.scrollTo({ top: 0 }));

  return (
    <>
      {heads[kind]}
      <form
        className="ask"
        onSubmit={(e) => {
          e.preventDefault();
          go();
        }}
      >
        <fieldset className="plain" disabled={busy}>
          <div className="qs">
            {kind === "new" ? (
              <>
                <Question no={1} title={say("What is it about, and why?", "عن ماذا، ولماذا؟")} miss={miss[1]}>
                  <label className="fld">
                    <span>{say("Its subject", "الموضوع")}</span>
                    <input
                      type="text" value={title} maxLength={200} dir={title ? "auto" : undefined} autoComplete="off" enterKeyHint="next" placeholder={say("Such as: Receiving stock at night", "مثال: Receiving stock at night")}
                      onChange={(e) => (clear(), setTitle(e.target.value))} onKeyDown={(e) => e.key === "Enter" && e.preventDefault()}
                    />
                  </label>
                  {near.length ? (
                    <div className="near" role="status">
                      <p>
                        <b>{say("Already written, and near this:", "لدينا بالفعل ما يقترب من هذا:")}</b>
                      </p>
                      <ul className="lines">
                        {near.map((d) => (
                          <li key={d.code}>
                            <Link href={`/documents/${d.code}`} target="_blank">
                              <bdi>
                                {d.code} {d.title}
                              </bdi>
                            </Link>
                            {inUse.some((x) => x.code === d.code) ? (
                              <span className="t">
                                <button type="button" className="lnk" onClick={() => turn("change", d.code)}>
                                  {say("It covers this: ask for a change to it", "تكفي: اطلب تعديلها")}
                                </button>
                              </span>
                            ) : (
                              <span className="t">{say("Being written now", "تُكتب الآن")}</span>
                            )}
                          </li>
                        ))}
                      </ul>
                      <label className="tick">
                        <input type="checkbox" checked={none === nearKey} onChange={(e) => (clear(), setNone(e.target.checked ? nearKey : ""))} />
                        {say("None of these covers it", "لا تكفي أي واحدة منها")}
                      </label>
                    </div>
                  ) : null}
                  {whyBox(say("What goes wrong today without it?", "ما المشكلة التي تحدث اليوم بدونه؟"))}
                </Question>
                <Question no={2} title={say("Who will work by it?", "مَن سيعمل به؟")} hint={say("They read it and sign before it starts.", "سيقرؤونه ويوقّعون قبل أن يبدأ العمل به.")} miss={miss[2]}>
                  <div className="checks">
                    {[EVERYONE, ...departments].map((name) => (
                      <label className="check" key={name}>
                        <input type="checkbox" checked={everyone ? name === EVERYONE : who.includes(name)} onChange={(e) => tick(name, e.target.checked)} />
                        <span>{name === EVERYONE ? <b>{say("Everyone", "كل الموظفين")}</b> : <bdi>{name}</bdi>}</span>
                      </label>
                    ))}
                  </div>
                </Question>
                {howSoon(3)}
              </>
            ) : kind === "change" ? (
              <>
                <Question no={1} title={say("What should change, and why?", "ما الذي يتغيّر، ولماذا؟")} miss={miss[1]}>
                  {which}
                  {whyBox(say("In your own words", "بكلماتك"), say("Name the step, or the page, if you know it.", "اذكر الخطوة أو الصفحة إن كنت تعرفها."))}
                </Question>
                {howSoon(2)}
              </>
            ) : (
              <Question no={1} title={say("Why is it no longer needed?", "لماذا لم نعد نحتاجها؟")} miss={miss[1]}>
                {which}
                {whyBox(say("In your own words", "بكلماتك"), say("If another document replaces it, name it.", "إن حلّت وثيقة أخرى مكانها، فاذكرها."))}
              </Question>
            )}
          </div>
          {said ? (
            <p className="msg err" role="alert">
              {said}
            </p>
          ) : null}
          <div className="send">
            <button className="btn" type="submit" aria-busy={busy}>
              {busy ? say("Sending…", "جارٍ الإرسال…") : say("Send it to Quality", "إرسال إلى الجودة")}
            </button>
            <p className="aft">
              {say("AEGIS fills in form QAS001-F01 from this. You see the answer on your Home.", "يملأ AEGIS نموذج QAS001-F01 من إجاباتك. الرد يظهر في صفحتك الرئيسية.")}
            </p>
          </div>
        </fieldset>
      </form>
      {kind === "new" || (kind === "change" && mayNew) ? (
        <p className="small" style={{ marginTop: 18 }}>
          <button type="button" className="lnk" onClick={() => turn(kind === "new" ? "change" : "new", "")}>
            {kind === "new" ? say("It is about a document we have", "الأمر يخص وثيقة لدينا") : say("We have no document for it: ask for a new SOP", "لا توجد وثيقة لهذا: اطلب SOP جديدًا")}
          </button>
        </p>
      ) : null}
    </>
  );
}
