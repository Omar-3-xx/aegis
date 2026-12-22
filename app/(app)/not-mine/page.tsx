import Link from "next/link";
import { passing } from "@/lib/not-mine";
import { cairoDay } from "@/lib/time";
import { dueWords } from "@/lib/home";
import { db, requireUser } from "@/server/context";
import { speakTo } from "@/server/lang";
import { ActionForm } from "@/ui/client";
import { told } from "@/ui/told";
import { InLang, PageHead } from "@/ui/ui";
import { notMineAction } from "./actions";

export const metadata = { title: "Not mine" };

/** GEN-15: one box and one name. The work goes to whoever it belongs to, its due day stands, and the audit trail keeps why. */
export default async function NotMine({ searchParams }: { searchParams: Promise<{ item?: string }> }) {
  const user = await requireUser();
  const store = db();
  const { lang, say } = await speakTo(user);
  const { item: key = "" } = await searchParams;
  const p = passing(store, user, typeof key === "string" ? key : "");
  if (!p) {
    return (
      <InLang lang={lang} className="col">
        <PageHead eyebrow={say("Not mine", "ليس من عملي")} title={say("This no longer waits for you.", "هذا لم يعد مطلوبًا منك.")} lead={say("It was done, or it is with someone else, or nobody else can do it.", "تم بالفعل، أو أصبح عند غيرك، أو لا يستطيع غيرك أن يفعله.")} />
        <p>
          <Link className="btn" href="/">
            {say("Home", "الرئيسية")}
          </Link>
        </p>
      </InLang>
    );
  }
  const { item, way, people } = p;
  const due = dueWords(lang, item, cairoDay());
  const next = people[0];
  const reason = (
    <label className="fld">
      <span>{way === "back" ? say("Why it is theirs", "لماذا هو من عمله") : say("Why it is not yours", "لماذا ليس من عملك")}</span>
      <textarea name="reason" rows={3} minLength={5} maxLength={500} required={way !== "shared"} dir="auto" />
      {way === "shared" ? <small>{say("In a few words. Not needed when you choose a name.", "في كلمات قليلة. غير مطلوب إذا اخترت اسمًا.")}</small> : way === "own" ? <small>{say("In a few words. If you know whose it is, write their name.", "في كلمات قليلة. وإن كنت تعرف صاحبه فاكتب اسمه.")}</small> : null}
    </label>
  );
  return (
    <InLang lang={lang} className="col">
      <PageHead
        eyebrow={say("Not mine", "ليس من عملي")}
        title={
          way === "back" ? (
            <>
              {say("Whose is it,", "لمن هو")} <em>{say("then?", "إذن؟")}</em>
            </>
          ) : (
            <>
              {say("Whose is it?", "لمن هذا العمل؟")} <em>{say("Say it once.", "قلها مرة واحدة.")}</em>
            </>
          )
        }
      />
      <div className="note ink">
        <b>
          <bdi>{item.title}</bdi>
        </b>
        <br />
        {told(lang, item.detail)}
        {due ? (
          <>
            {" · "}
            <span className={due.late ? "late" : undefined}>{due.says}</span>
          </>
        ) : null}
        {item.note ? <p className="said">{told(lang, item.note)}</p> : null}
      </div>
      {way === "back" && item.opens ? (
        <p>
          <Link className="btn" href={item.opens}>
            {say("Give it to the right person", "إعطاؤه لصاحبه")}
          </Link>
        </p>
      ) : null}
      <ActionForm action={notMineAction}>
        <input type="hidden" name="item" value={item.key} />
        {way === "back" ? (
          <p className="small">{say(`Or send it back to ${next.name}, with why it is theirs.`, `أو أعده إلى \u2068${next.name}\u2069، واكتب لماذا هو من عمله.`)}</p>
        ) : way === "own" ? (
          <p className="small">{say(`It goes to ${next.name}, who gives it to the right person.`, `سيصل إلى \u2068${next.name}\u2069، ليعطيه لصاحبه.`)}</p>
        ) : (
          <label className="fld">
            <span>{say("Who is it for?", "لمن هو؟")}</span>
            <select name="person" defaultValue="">
              <option value="">{say(`The next one: ${next.name}`, `التالي: \u2068${next.name}\u2069`)}</option>
              {people.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}, {u.job_title}
                </option>
              ))}
            </select>
          </label>
        )}
        {reason}
        <p className="small muted">{say("Its due day stands, and what you write is kept with your name.", "موعده لا يتغير، وما تكتبه يُحفظ باسمك.")}</p>
        <div className="acts">
          <button className="btn" type="submit">
            {way === "back" ? say(`Send it back to ${next.name}`, `إعادته إلى \u2068${next.name}\u2069`) : say("Pass it on", "تحويل")}
          </button>
          <Link href="/">{say("It is mine after all", "هو من عملي")}</Link>
        </div>
      </ActionForm>
    </InLang>
  );
}
