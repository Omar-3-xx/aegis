import Link from "next/link";
import type { ReactNode } from "react";
import { notFound } from "next/navigation";
import { arabicOf, dateIn, inside, timeIn } from "@/lib/arabic";
import { COPY_EVENTS, copyLabel, copyNo, eventsOf, getCopy, lastEvent, needsReviewStamp, seesCopies, seesCopy, verdict } from "@/lib/copies";
import { codeWithVersion, pad } from "@/lib/documents";
import { cairoDay, showDate, showTime } from "@/lib/time";
import { can } from "@/lib/users";
import { db, requireUser } from "@/server/context";
import { speakTo } from "@/server/lang";
import { ActionForm } from "@/ui/client";
import { OpenPaper, Stands } from "@/ui/copy-parts";
import { Pick, Reason } from "@/ui/issue-forms";
import { Lines, people, Send, Short } from "@/ui/quality-forms";
import { Facts, InLang, PageHead, Section, Table } from "@/ui/ui";
import { destroyCopiesAction, handCopyAction, loseCopyAction, printCopyAction, receiveCopyAction, returnCopiesAction, stampReviewedAction, voidCopyAction } from "../actions";

export const metadata = { title: "A printed copy" };

/** PC-04: one copy. The code on its stamp opens it here: first whether it may be worked from, then what its people can do. */
export default async function OneCopy({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  const store = db();
  const { id } = await params;
  const c = /^[1-9]\d{0,8}$/.test(id) ? getCopy(store, Number(id)) : null;
  if (!c) notFound();
  const { good, says } = verdict(c);
  const { lang, say } = await speakTo(user);
  const full = seesCopy(user, c);
  const holder = c.holder_id === user.id;
  const controller = can(user, "manageCopies");
  const quality = can(user, "takeBackCopies");
  const events = eventsOf(store, c.id);
  const given = lastEvent(events, "received");
  const today = cairoDay();
  const out = c.stand === "to_sign" || c.stand === "in_use" || c.stand === "to_collect";
  const inForce = c.stand === "to_print" || c.stand === "to_sign" || c.stand === "in_use";
  const me = <input type="hidden" name="copy" value={c.id} />;

  return (
    <InLang lang={lang}>
      <PageHead eyebrow={say(`Printed copy ${copyNo(c)}`, `نسخة مطبوعة رقم ${copyNo(c)}`)} code={codeWithVersion(c, c.issue_no)} title={<bdi>{c.title}</bdi>}>
        <p className={good ? "verdict" : "verdict bad"}>
          <b>{say(says, arabicOf(says) ?? says)}</b>
          <span>
            {say(`Copy ${copyNo(c)}, issue ${pad(c.issue_no, 2)}`, `النسخة ${copyNo(c)}، الإصدار ${pad(c.issue_no, 2)}`)}
          </span>
        </p>
      </PageHead>

      {!full ? (
        <p className="acts">
          <Link className="btn" href={`/documents/${c.code}`}>
            {say("Open the issue in use", "فتح الإصدار الساري")}
          </Link>
        </p>
      ) : null}

      {holder && c.stand === "to_sign" ? (
        <Section title={say("Sign for it", "توقيع الاستلام")}>
          <ActionForm action={receiveCopyAction.bind(null, c.id)}>
            <p>
              {say("Sign only when the paper is in your hands. Signing records:", "وقّع فقط والورقة في يدك. يُسجَّل بتوقيعك:")}{" "}
              <b>
                <bdi lang="en">&ldquo;I received copy {copyNo(c)} of {codeWithVersion(c, c.issue_no)} issue {pad(c.issue_no, 2)}.&rdquo;</bdi>
              </b>{" "}
              {say(`Keep it at ${c.place}, do not photocopy it, and hand it back when a new issue starts.`, `احفظها في ${inside(c.place)}، ولا تصوّرها، وأعدها عند بدء إصدار جديد.`)}
            </p>
            <label className="fld">
              <span>{say("Your password, to sign", "كلمة المرور الخاصة بك، وهي توقيعك")}</span>
              <input type="password" name="password" autoComplete="current-password" required />
            </label>
            <Send>{say("Sign: I received it", "توقيع: استلمتها")}</Send>
          </ActionForm>
        </Section>
      ) : null}

      {full && controller && (c.stand === "to_print" || c.stand === "to_sign") ? (
        <Section title={c.prints ? "The paper" : "Print it"}>
          <OpenPaper store={store} user={user} copies={[c]} />
          {c.prints ? (
            <details className="panel">
              <summary>Print it again</summary>
              <ActionForm action={printCopyAction.bind(null, c.id)}>
                <Reason hint="Such as a jammed printer, or another person who keeps it. Destroy the earlier sheets: only one paper of each copy may exist." />
                <Send>Print it again</Send>
              </ActionForm>
            </details>
          ) : (
            <ActionForm action={printCopyAction.bind(null, c.id)}>
              <p>The blue stamp, the copy number and its person go on every page.</p>
              <Send>Print copy {copyNo(c)}</Send>
            </ActionForm>
          )}
        </Section>
      ) : null}

      {controller && needsReviewStamp(c) ? (
        <Section title="Stamp it Reviewed">
          <ActionForm action={stampReviewedAction}>
            {me}
            <p>The issue was reviewed on {showDate(c.last_reviewed_on)} with no change. Put the Reviewed stamp and that date on the paper, then record it.</p>
            <Short name="day" type="date" label="Stamped on" value={today} required />
            <Send>Record the stamp</Send>
          </ActionForm>
        </Section>
      ) : null}

      {quality && c.stand === "returned" ? (
        <Section title="Destroy it">
          <ActionForm action={destroyCopiesAction}>
            {me}
            <div className="row">
              <Short name="day" type="date" label="Destroyed on" value={today} required />
              <Short name="how" label="How" value="Shredded" required />
            </div>
            <Send>Record that it is destroyed</Send>
          </ActionForm>
        </Section>
      ) : null}

      {full ? (
        <Section title={say("The copy", "النسخة")}>
          <Facts
            items={[
              [say("Where it stands", "حالتها"), <Stands key="s" store={store} c={c} lang={lang} />],
              [say("Kept at", "مكانها"), <bdi key="p">{`${c.place}, ${c.department_name}`}</bdi>],
              [say("Kept by", "عند"), c.holder_active ? c.holder : `${c.holder}, who left`],
              [say("Signed for", "توقيع الاستلام"), given && given.holder_id === c.holder_id ? timeIn(lang, given.at) : say("Not yet", "ليس بعد")],
              [say("Given by", "سلّمها"), say(`${c.issuer}, ${showTime(c.issued_at)}`, `${inside(c.issuer)}، ${timeIn("ar", c.issued_at)}`)],
              [say("Printed", "طُبعت"), c.prints ? say(`${c.prints === 1 ? "Once" : `${c.prints} times`}, last on ${showTime(lastEvent(events, "printed")?.at)}`, `عدد المرات ${c.prints}، آخرها ${timeIn("ar", lastEvent(events, "printed")!.at)}`) : say("Not yet", "ليس بعد")],
              ...(c.reviewed_on ? [[say("Reviewed stamp", "ختم المراجعة"), say(`For the review of ${showDate(c.reviewed_on)}`, `لمراجعة ${dateIn("ar", c.reviewed_on)}`)] as [string, string]] : []),
              ...(c.replaces_id ? [[say("In place of", "بدلًا من"), <Link key="r" className="id" href={`/documents/copies/${c.replaces_id}`}>{say("the copy kept there before", "النسخة السابقة في المكان نفسه")}</Link>] as [string, ReactNode]] : []),
              [say("Document", "الوثيقة"), <Link key="d" className="id" href={seesCopies(user) ? `/documents/${c.code}/copies` : `/documents/${c.code}`}>{c.code}</Link>],
            ]}
          />
          {holder && c.stand === "in_use" ? <p className="small muted">{say("You keep this copy. If you change your place, leave it behind or lose it, tell Document Control at once.", "هذه النسخة عندك. إذا غيّرت مكانك أو تركتها أو فقدتها، أبلغ ضبط الوثائق فورًا.")}</p> : null}
        </Section>
      ) : null}

      {quality && (out || c.stand === "lost") && !holder ? (
        <Section title={c.stand === "to_collect" ? "Take it back" : c.stand === "lost" ? "It was found" : "Something changed"}>
          <details className="panel" open={c.stand === "to_collect"}>
            <summary>{c.stand === "lost" ? "It was found and handed back" : "It was handed back"}</summary>
            <ActionForm action={returnCopiesAction}>
              {me}
              <div className="row">
                <Short name="day" type="date" label="Handed back on" value={today} required />
                <Short name="note" label={c.stand === "to_collect" ? "Note, if there is something to say" : "Why, or where it was found"} max={500} required={c.stand !== "to_collect"} />
              </div>
              <Send>Record that it is back</Send>
            </ActionForm>
          </details>
          {c.stand !== "lost" ? (
            <details className="panel">
              <summary>It is lost</summary>
              <ActionForm action={loseCopyAction.bind(null, c.id)} confirm={`Report ${copyLabel(c).toLowerCase()} lost?`}>
                <Short name="day" type="date" label="Found missing on" value={today} required />
                <Reason hint="What happened, and where it was looked for. The Quality Approver is told. Decide with them whether a deviation is needed." />
                <Send warn>Report it lost</Send>
              </ActionForm>
            </details>
          ) : null}
        </Section>
      ) : null}
      {quality && out && holder ? <p className="small muted">You keep this copy yourself, so another person in Quality records it when you hand it back or lose it.</p> : null}

      {controller && inForce ? (
        <details className="panel">
          <summary>Give it to another person</summary>
          <ActionForm action={handCopyAction.bind(null, c.id)}>
            <Pick name="holder" label="Who keeps it from now on" value={null} options={people(store).filter((o) => o.value !== c.holder_id)} hint={`It stays at ${c.place}. They sign for it.`} required />
            <Reason />
            <Send>Give it to this person</Send>
          </ActionForm>
        </details>
      ) : null}
      {controller && (c.stand === "to_print" || c.stand === "to_void") ? (
        <details className="panel" open={c.stand === "to_void"}>
          <summary>Set its number aside, it was never printed</summary>
          <ActionForm action={voidCopyAction.bind(null, c.id)}>
            <Reason hint="The number stays in the register and is not given again." />
            <Send warn>Set it aside</Send>
          </ActionForm>
        </details>
      ) : null}

      {full ? (
        <Section title="What happened to it" count={events.length}>
          <Table
            rows={[...events].reverse()}
            keyOf={(e) => e.id}
            empty=""
            columns={[
              { label: "On", width: "20%", cell: (e) => showDate(e.on_day) },
              { label: "What", cell: (e) => <><b>{COPY_EVENTS[e.kind]}</b>{e.kind === "handed" ? `: ${e.holder}` : ""}{e.note ? <div className="small"><Lines>{e.note}</Lines></div> : null}</> },
              { label: "Recorded by", width: "30%", cell: (e) => <>{e.by}<div className="small muted">{showTime(e.at)}</div></> },
            ]}
          />
        </Section>
      ) : null}
    </InLang>
  );
}
