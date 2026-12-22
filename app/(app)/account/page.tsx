import Link from "next/link";
import { timeIn } from "@/lib/arabic";
import { MIN_PASSWORD } from "@/lib/auth/password";
import { copiesHeldBy, seesCopies } from "@/lib/copies";
import { isOfQuality } from "@/lib/screens";
import { signInsOf } from "@/lib/users";
import { signOutAction } from "@/server/auth-actions";
import { db, requireUser } from "@/server/context";
import { speakTo } from "@/server/lang";
import { ActionForm } from "@/ui/client";
import { PasswordBox } from "@/ui/password-box";
import { Facts, InLang, PageHead, Section } from "@/ui/ui";
import { changePasswordAction } from "./actions";

export const metadata = { title: "Your account" };

/** AC-03, GEN-16: what is the person's own: their training record, their papers, their password. Nobody else ever sees the password. */
export default async function Account() {
  const user = await requireUser();
  const store = db();
  const { lang, say } = await speakTo(user);
  const signIns = signInsOf(store, user.id).map((at) => timeIn(lang, at));
  const doors = [
    { href: "/training", name: say("Your training", "تدريبك"), about: say("What is open, and what you have read, passed and signed", "المطلوب منك، وما قرأته واجتزته ووقّعت عليه") },
    { href: "/training/certificates", name: say("Your certificates", "شهاداتك"), about: say("To open or print", "للفتح أو الطباعة") },
    ...(seesCopies(user) || copiesHeldBy(store, user.id).length ? [{ href: "/documents/copies", name: say("Printed copies", "النسخ المطبوعة"), about: say("The numbered papers, and who keeps them", "الأوراق المرقّمة التي تحتفظ بها") }] : []),
    ...(isOfQuality(user) ? [] : [{ href: "/quality", name: say("Your quality records", "سجلات الجودة الخاصة بك"), about: say("Every complaint, deviation or other record you are part of", "كل شكوى أو انحراف أو سجل آخر تشارك فيه") }]),
    { href: "/backup", name: say("Your copy of AEGIS", "نسختك من AEGIS"), about: say("Your own records, to keep on this computer", "سجلاتك أنت، لتحفظها على هذا الجهاز") },
    { href: "/how-to", name: say("How do I…?", "كيف أعمل…؟"), about: say("Short steps, in Arabic and English", "خطوات قصيرة بالعربية والإنجليزية") },
  ];
  return (
    <InLang lang={lang}>
      <PageHead
        eyebrow={say("Your account", "حسابك")}
        title={
          <>
            <bdi>{user.name}</bdi>
          </>
        }
        lead={<bdi>{user.job_title}</bdi>}
      />
      <nav className="starts" aria-label={say("What is yours", "ما يخصك")} style={{ marginTop: 0 }}>
        {doors.map((d) => (
          <Link key={d.href} href={d.href}>
            <b>{d.name}</b>
            <span>{d.about}</span>
          </Link>
        ))}
      </nav>

      <Section title={say("Your password", "كلمة المرور")}>
        <p>{say("Give the password you sign in with now, then the new one twice. Every other place you are signed in is signed out; this one stays signed in.", "اكتب كلمة المرور الحالية، ثم الجديدة مرتين. سيتم الخروج من كل جهاز آخر، ويبقى هذا الجهاز كما هو.")}</p>
        <ActionForm action={changePasswordAction}>
          <label className="fld">
            <span>{say("Present password", "كلمة المرور الحالية")}</span>
            <PasswordBox lang={lang} name="current" autoComplete="current-password" required />
            <small>{say("Five wrong passwords in a row lock the account until a System Administrator unlocks it.", "خمس محاولات خاطئة متتالية تقفل الحساب حتى يفتحه مسؤول النظام.")}</small>
          </label>
          <label className="fld">
            <span>{say("New password", "كلمة المرور الجديدة")}</span>
            <PasswordBox lang={lang} name="password" autoComplete="new-password" minLength={MIN_PASSWORD} maxLength={200} required />
            <small>{say(`At least ${MIN_PASSWORD} characters. AEGIS never shows, prints or sends it.`, `${MIN_PASSWORD} حرفًا على الأقل. لا يعرضها AEGIS ولا يطبعها ولا يرسلها.`)}</small>
          </label>
          <label className="fld">
            <span>{say("New password, again", "كلمة المرور الجديدة مرة أخرى")}</span>
            <PasswordBox lang={lang} name="again" autoComplete="new-password" minLength={MIN_PASSWORD} maxLength={200} required />
          </label>
          <button className="btn" type="submit">
            {say("Change password", "تغيير كلمة المرور")}
          </button>
        </ActionForm>
      </Section>

      <Section title={say("When you signed in", "متى دخلت")}>
        <Facts
          items={[
            [say("Latest sign-in", "آخر دخول"), signIns[0] ?? say("Not recorded", "غير مسجل")],
            [say("The ones before", "ما قبله"), signIns.length > 1 ? signIns.slice(1).join(" · ") : say("None before it", "لا يوجد")],
          ]}
        />
        <p className="small">{say("Not you at one of those times? Change your password and tell a System Administrator.", "لم تكن أنت في أحد هذه المواعيد؟ غيّر كلمة المرور وأبلغ مسؤول النظام.")}</p>
      </Section>
      {/* On a phone the bar has no room for it. */}
      <form action={signOutAction} style={{ marginTop: 28 }}>
        <button className="btn ghost" type="submit">
          {say("Sign out", "خروج")}
        </button>
      </form>
    </InLang>
  );
}
