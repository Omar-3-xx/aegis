import Link from "next/link";
import type { ReactNode } from "react";
import { canRaise } from "@/lib/issue-workflow";
import type { PlaceId } from "@/lib/places";
import { placesFor } from "@/lib/screens";
import { APP_VERSION } from "@/lib/version";
import { hasArabic, ROLE_LABELS } from "@/lib/users";
import { signOutAction } from "@/server/auth-actions";
import { requireUser } from "@/server/context";
import { speakTo } from "@/server/lang";
import { languageAction } from "@/server/lang-actions";
import { Places, ReportDoor, ThumbBar } from "@/ui/places";
import { ShieldMark } from "@/ui/ui";

const PLACES_AR: Record<PlaceId, string> = { home: "الرئيسية", documents: "الوثائق", records: "السجلات", training: "التدريب", administration: "الإدارة" };

/**
 * GEN-16: the bar holds the places this person works in, the door every problem comes through, and the person. An
 * employee's bar and own pages are in Arabic or English, by one button; every other screen is in English, whatever the bar.
 */
export default async function AppLayout({ children }: { children: ReactNode }) {
  const user = await requireUser();
  const { lang, say } = await speakTo(user);
  const dir = lang === "ar" ? "rtl" : "ltr";
  const roles = user.roles.filter((r) => r !== "employee").map((r) => ROLE_LABELS[r]);
  const places = placesFor(user).map((p) => ({ ...p, label: say(p.label, PLACES_AR[p.id]) }));
  const report = canRaise(user) ? { href: "/report", label: say("Report it", "إبلاغ") } : null;
  const other = lang === "ar" ? "en" : "ar";
  return (
    <>
      <header className="bar" lang={lang} dir={dir}>
        <div className="bar-in">
          <Link href="/" className="brand">
            <ShieldMark />
            <span lang="en" dir="ltr">
              <span className="brand-name">AEGIS</span>
              <span className="brand-sub">Sato Quality Management System</span>
            </span>
          </Link>
          <nav className="nav" aria-label={say("Places", "الأماكن")}>
            <Places places={places} />
          </nav>
          <div className="who">
            {report ? <ReportDoor way={report} className="rep" /> : null}
            {hasArabic(user) ? (
              <form action={languageAction} className="lang">
                <input type="hidden" name="lang" value={other} />
                <button className="link" type="submit" lang={other}>
                  {other === "en" ? "English" : "العربية"}
                </button>
              </form>
            ) : null}
            <Link href="/account" className="me" title={say("Your account", "حسابك")}>
              <b>{user.name}</b>
              <span lang="en" dir="ltr">{roles.length ? roles.join(" · ") : user.job_title}</span>
            </Link>
            <form action={signOutAction} className="out">
              <button className="link" type="submit">
                {say("Sign out", "خروج")}
              </button>
            </form>
          </div>
        </div>
      </header>
      <main className="main" lang="en" dir="ltr">
        {children}
      </main>
      <footer className="foot" lang={lang} dir={dir}>
        <span>AEGIS {APP_VERSION}</span>
        <Link href="/how-to">{say("How do I…?", "كيف أعمل…؟")}</Link>
        <span>{say("Times shown in Cairo time", "كل المواعيد بتوقيت القاهرة")}</span>
        <span>{say("Paper period: the signed paper original is the official record", "فترة الورق: الأصل الورقي الموقّع هو السجل الرسمي")}</span>
      </footer>
      <div lang={lang} dir={dir}>
        <ThumbBar places={places} report={report} more={say("More", "المزيد")} label={say("Places", "الأماكن")} />
      </div>
    </>
  );
}
