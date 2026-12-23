import Link from "next/link";
import { redirect } from "next/navigation";
import { GAP_ORDER, GAPS, gapsOf, intendedGaps, lastLook, mendsGap, openGaps, readsGaps, type Gap } from "@/lib/gaps";
import { cairoDay, showDate } from "@/lib/time";
import { countOf, inWords, withStop } from "@/lib/words";
import { db, requireUser } from "@/server/context";
import { ActionForm } from "@/ui/client";
import { PageHead, Section } from "@/ui/ui";
import { gapAction } from "./actions";

export const metadata = { title: "What is missing" };

/** What was mended is read here for this long; the audit trail keeps all of it. */
const MENDED_SHOWN = 30;

/** GP-01 to GP-03: what is missing in AEGIS itself, each line with the place where it is mended, and what was said to be intended. */
export default async function Gaps() {
  const user = await requireUser();
  if (!readsGaps(user)) redirect("/");
  const store = db();
  const open = openGaps(store), intended = intendedGaps(store), mended = gapsOf(store, "mended").slice(0, MENDED_SHOWN);
  const look = lastLook(store);

  const Say = ({ g, yes }: { g: Gap; yes: boolean }) => (
    <details className="more">
      <summary>{yes ? "This is intended" : "Look for it again"}</summary>
      <ActionForm action={gapAction.bind(null, g.id, yes)} className="f">
        <label className="fld">
          <span>Why</span>
          <input name="reason" required minLength={5} maxLength={500} />
        </label>
        <button className="btn ghost small" type="submit">
          {yes ? "It is intended" : "Look for it again"}
        </button>
      </ActionForm>
    </details>
  );

  return (
    <div className="col">
      <PageHead
        eyebrow="What is missing"
        title={open.length ? <>{inWords(open.length, "thing")} <em>to mend.</em></> : !look ? <>Not looked for <em>yet.</em></> : intended.length ? <>Nothing <em>to mend.</em></> : <>Nothing is <em>missing.</em></>}
        lead={`AEGIS looks every Sunday${look ? `, last on ${showDate(look)}` : ", and has not looked yet"}. A role nobody holds is found the same night. A line leaves by itself once it is mended.`}
      />
      {GAP_ORDER.map((kind) => {
        const these = open.filter((g) => g.kind === kind), k = GAPS[kind], mine = mendsGap(user, kind);
        if (!these.length) return null;
        return (
          <Section key={kind} title={k.title} count={these.length} id={kind}>
            <p className="small">{k.why}.</p>
            <ul className="lines">
              {these.map((g) => (
                <li key={g.id}>
                  <b>{g.says}</b>
                  <span className="t">
                    Found on {showDate(cairoDay(g.found_at))}
                    {mine ? <> · <Link href={k.href(g.ref)}>{k.mend}</Link></> : null}
                  </span>
                  {mine ? <Say g={g} yes /> : null}
                </li>
              ))}
            </ul>
          </Section>
        );
      })}
      {intended.length ? (
        <details className="fold">
          <summary>Said to be intended ({intended.length})</summary>
          <ul className="lines">
            {intended.map((g) => (
              <li key={g.id}>
                <b>{g.says}</b>
                <span className="t">
                  {withStop(g.intended!.reason)} {g.intended!.by}, {showDate(cairoDay(g.intended!.at))}
                </span>
                {mendsGap(user, g.kind) ? <Say g={g} yes={false} /> : null}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
      {mended.length ? (
        <details className="fold">
          <summary>Mended ({countOf(mended.length, "line")})</summary>
          <ul className="lines">
            {mended.map((g) => (
              <li key={g.id}>
                {g.says}
                <span className="t">
                  Found on {showDate(cairoDay(g.found_at))}, mended by {showDate(cairoDay(g.mended_at!))}
                </span>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  );
}
