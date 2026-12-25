import Link from "next/link";
import { notFound } from "next/navigation";
import { guideOf } from "@/lib/guides";
import { isManagerOfAnyone } from "@/lib/training";
import { db, requireUser } from "@/server/context";
import { speakTo } from "@/server/lang";
import { GuideSteps } from "@/ui/guides";
import { InLang, PageHead } from "@/ui/ui";

export const metadata = { title: "Your guide" };

/** GEN-06: the guide of a role this person holds, read in AEGIS. On a phone, which shows no PDF inside a page, it is read the same way. */
export default async function GuidePage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  const guide = guideOf(user, isManagerOfAnyone(db(), user), (await params).id);
  if (!guide) notFound();
  const { lang, say } = await speakTo(user);
  return (
    <InLang lang={lang}>
      <PageHead
        eyebrow={say("Your guide", "دليلك")}
        title={
          <>
            {say(guide.name, guide.ar)}: <em>{say("who does what, step by step.", "من يفعل ماذا، خطوة بخطوة.")}</em>
          </>
        }
      >
        <p className="acts">
          <a className="btn" href={`/files/guide/${guide.id}?download=1`}>
            {say("Download", "تنزيل")}
          </a>
          <Link className="btn ghost" href="/">
            {say("Back to Home", "العودة إلى الرئيسية")}
          </Link>
        </p>
      </PageHead>
      <GuideSteps guide={guide} lang={lang} />
    </InLang>
  );
}
