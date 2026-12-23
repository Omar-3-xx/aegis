import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { copiesOf, inView, needsReviewStamp, placesBefore, seesCopies, whyNotIssue, type CopyRow } from "@/lib/copies";
import { codeWithVersion, effectiveIssue, getDocument, opensDocument, pad } from "@/lib/documents";
import { num, departments } from "@/lib/settings";
import { cairoDay, showDate } from "@/lib/time";
import { can } from "@/lib/users";
import { countOf } from "@/lib/words";
import { db, requireUser } from "@/server/context";
import { ActionForm } from "@/ui/client";
import { BackBy, CopyTable, OpenPaper, TickCopies } from "@/ui/copy-parts";
import { Pick } from "@/ui/issue-forms";
import { people, Send, Short } from "@/ui/quality-forms";
import { PageHead, Section } from "@/ui/ui";
import { destroyCopiesAction, giveCopyAction, printAllAction, returnCopiesAction, samePlacesAction, stampReviewedAction } from "../../copies/actions";

export async function generateMetadata({ params }: { params: Promise<{ code: string }> }) {
  return { title: `Printed copies of ${decodeURIComponent((await params).code)}` };
}

/** PC-01 to PC-08: the printed copies of one document. What has to be done now comes first, one step after another. */
export default async function CopiesOfDocument({ params }: { params: Promise<{ code: string }> }) {
  const user = await requireUser();
  const store = db();
  const doc = getDocument(store, decodeURIComponent((await params).code));
  if (!doc) notFound();
  if (!seesCopies(user)) redirect("/documents/copies");
  // Its copies open to whoever may open the document itself (DC-09).
  if (!opensDocument(store, user, doc.id)) notFound();
  const controller = can(user, "manageCopies");
  const quality = can(user, "takeBackCopies");
  const issue = effectiveIssue(store, doc.id);
  const all = copiesOf(store, doc.id);
  const now = all.filter((c) => c.issue_id === issue?.id && inView(c, "out"));
  const places = controller && issue ? placesBefore(store, issue.id) : [];
  const toPrint = controller ? now.filter((c) => c.stand === "to_print") : [];
  const toCollect = all.filter((c) => inView(c, "collect"));
  const mine = quality ? toCollect.filter((c) => c.stand === "to_collect" && c.holder_id !== user.id) : [];
  const others = toCollect.filter((c) => !mine.includes(c));
  const toDestroy = quality ? all.filter((c) => c.stand === "returned") : [];
  const toStamp = controller ? now.filter(needsReviewStamp) : [];
  const ended = all.filter((c) => inView(c, "ended"));
  const stop = whyNotIssue(store, issue);
  const today = cairoDay();
  const of = (c: CopyRow) => c.holder;
  const giving = !now.length && !places.length;

  return (
    <>
      <PageHead
        eyebrow="Printed copies"
        code={issue ? codeWithVersion(doc, issue.issue_no) : doc.code}
        title={doc.title}
        lead={issue ? `Issue ${pad(issue.issue_no, 2)}, in use since ${showDate(issue.effective_date)}. ${now.length ? `${countOf(now.length, "printed copy", "printed copies")} of it.` : "No printed copy of it yet."}` : "No issue of this document is in use, so no copy is given."}
      >
        <p className="acts noprint" style={{ marginTop: 14 }}>
          {now.length ? (
            <Link className="btn ghost" href={`/documents/${doc.code}/copies/paper`}>
              Distribution list to sign (QAS001-F02)
            </Link>
          ) : null}
          <Link className="btn ghost" href={`/documents/${doc.code}`}>
            The document
          </Link>
          <Link className="btn ghost" href="/documents/copies">
            All printed copies
          </Link>
        </p>
      </PageHead>

      {places.length && issue ? (
        <Section title="Give the new issue" count={places.length}>
          <p>These places kept a printed copy of the issue before. One button gives each of them its copy of issue {pad(issue.issue_no, 2)}, for the same person.</p>
          <ul className="sq">
            {places.map((c) => (
              <li key={c.id}>
                <b>{c.place}</b>, {c.department_name}: {c.holder_active ? c.holder : <>{c.holder} left. Give this place its copy below, to the person who keeps it now</>}
              </li>
            ))}
          </ul>
          {stop ? <p className="note">{stop}</p> : places.some((c) => c.holder_active) ? (
            <ActionForm action={samePlacesAction.bind(null, issue.id)}>
              <Send>Give {countOf(places.filter((c) => c.holder_active).length, "place its copy", "places their copies")}</Send>
            </ActionForm>
          ) : null}
        </Section>
      ) : null}

      {controller ? <OpenPaper store={store} user={user} copies={now} /> : null}
      {toPrint.length ? (
        <Section title="Print" count={toPrint.length}>
          <ActionForm action={printAllAction.bind(null, toPrint.map((c) => c.id))}>
            <p>The blue stamp, the copy number and its person go on every page, with a code that says whether the copy is still in use.</p>
            <Send>{toPrint.length === 1 ? "Print the copy" : `Print all ${toPrint.length} together`}</Send>
          </ActionForm>
        </Section>
      ) : null}

      {toStamp.length ? (
        <Section title="Stamp Reviewed" count={toStamp.length}>
          <ActionForm action={stampReviewedAction}>
            <p>The issue was reviewed on {showDate(issue!.last_reviewed_on)} with no change. Put the Reviewed stamp and that date on each paper, then record it.</p>
            <TickCopies rows={toStamp} />
            <Short name="day" type="date" label="Stamped on" value={today} required />
            <Send>Record the stamp</Send>
          </ActionForm>
        </Section>
      ) : null}

      {toCollect.length ? (
        <Section title="Collect the old copies" count={toCollect.length}>
          {mine.length ? (
            <ActionForm action={returnCopiesAction}>
              <TickCopies rows={mine} about={(c) => <>{of(c)}. <BackBy store={store} c={c} /></>} />
              <div className="row">
                <Short name="day" type="date" label="Handed back on" value={today} required />
                <Short name="note" label="Note, if there is something to say" max={500} />
              </div>
              <Send>Record that they are back</Send>
            </ActionForm>
          ) : null}
          {others.length ? <CopyTable store={store} rows={others} empty="" /> : null}
          <p className="small muted">They are due back within {countOf(num(store, "P-09"), "working day")} of the day the new issue starts. One that cannot be found is reported lost on its own page.{quality ? <> With a scanner, <Link href="/documents/copies/scan">scan the papers</Link> as they come back.</> : null}</p>
        </Section>
      ) : null}

      {toDestroy.length ? (
        <Section title="Destroy what came back" count={toDestroy.length}>
          <ActionForm action={destroyCopiesAction}>
            <TickCopies rows={toDestroy} about={of} />
            <div className="row">
              <Short name="day" type="date" label="Destroyed on" value={today} required />
              <Short name="how" label="How" value="Shredded" required />
            </div>
            <Send>Record that they are destroyed</Send>
          </ActionForm>
          <p className="small muted">
            With a scanner, <Link href="/documents/copies/scan?mode=destroy">scan each paper</Link> as it goes to the shredder.
          </p>
        </Section>
      ) : null}

      {now.length ? (
        <Section title="In use" count={now.length}>
          <CopyTable store={store} rows={now} empty="" />
        </Section>
      ) : null}

      {controller && issue ? (
        stop ? (
          places.length ? null : <p className="note">{stop}</p>
        ) : (
          <details className="fold" open={giving}>
            <summary>{now.length ? "Give another copy" : "Give a copy"}</summary>
            <ActionForm action={giveCopyAction.bind(null, issue.id)}>
              <div className="row">
                <Pick name="holder" label="Who keeps it" value={null} options={people(store)} required />
                <Pick name="department" label="Department" value={null} options={departments(store).map((d) => ({ value: d.code, label: d.name }))} required />
              </div>
              <Short name="place" label="Where it is kept" hint="In English, because it is printed on the copy. Such as Quality office, shelf 2." max={60} required />
              <Send>Give it the next number</Send>
            </ActionForm>
            {!issue.effective_sha256 ? (
              <p className="small muted">This paper was uploaded, so its own heading may still say Draft. You can add a copy that says Effective on the page of the document first.</p>
            ) : null}
          </details>
        )
      ) : null}

      {ended.length ? (
        <details className="fold">
          <summary>
            Ended <span className="small muted">{countOf(ended.length, "copy", "copies")}</span>
          </summary>
          <CopyTable store={store} rows={ended} empty="" />
        </details>
      ) : null}
    </>
  );
}
