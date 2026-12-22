import Link from "next/link";
import { startsFor } from "@/lib/home";
import { HARM_FIRST, HARM_FIRST_AR } from "@/lib/harm-words";
import { hasClaude } from "@/lib/sop-reader";
import { whatIsThisAction } from "@/server/claude-draft";
import { db, requireUser } from "@/server/context";
import { speakTo } from "@/server/lang";
import { InLang, PageHead } from "@/ui/ui";
import { WhatIsThis } from "@/ui/what-is-this";

export const metadata = { title: "Report it" };

/** GEN-06, GEN-16: the one door for everything a person may report. What Quality opens itself is on Records. */
export default async function Report() {
  const user = await requireUser();
  const { lang, say } = await speakTo(user);
  const doors = startsFor(db(), user).report;
  return (
    <InLang lang={lang} className="col">
      <PageHead
        eyebrow={say("Report it", "إبلاغ")}
        title={
          <>
            {say("What happened?", "ماذا حدث؟")} <em>{say("Choose the nearest.", "اختر الأقرب.")}</em>
          </>
        }
      />
      <p className="note" role="note">
        <b>{say("Was a patient unwell or hurt?", "هل تعب مريض أو أصابه ضرر؟")}</b> {say(HARM_FIRST, HARM_FIRST_AR)}
      </p>
      {doors.length ? (
        <>
          <nav className="starts" aria-label={say("What happened?", "ماذا حدث؟")}>
            {doors.map((d) => (
              <Link key={d.href} href={d.href}>
                <b>{say(d.name, d.ar?.name ?? d.name)}</b>
                <span>{say(d.about, d.ar?.about ?? d.about)}</span>
              </Link>
            ))}
          </nav>
          <WhatIsThis action={whatIsThisAction} claude={hasClaude()} lang={lang} />
        </>
      ) : (
        <p className="lead">The Inspector role reads only.</p>
      )}
    </InLang>
  );
}
