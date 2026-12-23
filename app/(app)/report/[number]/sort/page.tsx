import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { COMPLAINERS, SAFETY, SAMPLES } from "@/lib/complaint";
import { productsKnown, TYPES } from "@/lib/deviation";
import { HOLDS } from "@/lib/deviation-work";
import { PLACES, STAGES } from "@/lib/nonconformance";
import { listRecords, type Kind } from "@/lib/quality-record";
import { HARM_SAID, harmSaid, isWaiting, notesOf, safetyOf, seenReport, sortsOf, standingOf, titleOf, wordsOf } from "@/lib/report";
import { complainerFrom, hurtIn, keptWith, LEVEL_SAID, notWith, pvAwaited, recordsNear, reportsNear, safetyFrom, suggested, WAY_SAID } from "@/lib/report-sort";
import { answerSaid, waits } from "@/lib/safety";
import { departments } from "@/lib/settings";
import { hasClaude } from "@/lib/sop-reader";
import { cairoDay, showDate, showTime } from "@/lib/time";
import { countOf, withStop } from "@/lib/words";
import { whatIsThisAction } from "@/server/claude-draft";
import { db, requireCan } from "@/server/context";
import { Pick, type Option } from "@/ui/issue-forms";
import { Choose, options, people, qualityPeople, Short } from "@/ui/quality-forms";
import { ReportPhoto, Said } from "@/ui/report-parts";
import { SortForm } from "@/ui/sort-form";
import { PageHead, Section } from "@/ui/ui";
import { sortReportAction } from "../../actions";

export async function generateMetadata({ params }: { params: Promise<{ number: string }> }) {
  return { title: `Sort ${decodeURIComponent((await params).number)}` };
}

const choices = <K extends string>(said: Record<K, { name: string; means: string }>) => (Object.keys(said) as K[]).map((value) => ({ value, ...said[value] }));
const OPENS: Kind[] = ["complaint", "deviation", "nonconformance", "capa", "change", "recall", "audit"];

/** RP-04: Quality gives three answers, and the report has an owner. What was written stands above, what stands near it beside. */
export default async function SortReport({ params }: { params: Promise<{ number: string }> }) {
  const user = await requireCan("manageIssues");
  const store = db();
  const p = seenReport(store, user, decodeURIComponent((await params).number));
  if (!p) notFound();
  if (!isWaiting(store, p.id)) redirect(`/report/${p.number}`);
  const today = cairoDay();
  const notes = notesOf(store, p.id);
  const before = sortsOf(store, p.id).at(-1);
  const guess = suggested(p);
  const q = safetyOf(store, p);
  const reports = reportsNear(store, p, today);
  const kept = keptWith(store, p.id);
  const holding = reports.filter((r) => !notWith(store, p, r));
  const records = recordsNear(store, p);
  const products = productsKnown(store);
  const said = wordsOf(store, p);

  // How much each person follows already, beside their name.
  const has = new Map<number, number>();
  for (const kind of OPENS) for (const r of listRecords(store, user, kind)) has.set(r.owner_id, (has.get(r.owner_id) ?? 0) + 1);
  const counted = (list: Option[]) => list.map((o) => ({ ...o, label: `${o.label}${has.get(Number(o.value)) ? ` (${countOf(has.get(Number(o.value))!, "open record")})` : ""}` }));
  const owner = (list: Option[], hint: string) => <Pick name="owner" label="Who follows it" hint={hint} value={null} options={counted(list)} required />;
  const product = (required: boolean) => (
    <label className="fld">
      <span>Product</span>
      <input name="product" list="sort-products" defaultValue={p.product} maxLength={200} required={required} autoComplete="off" />
      <small>As registered. Choose it from the list when it is there.</small>
    </label>
  );
  const batch = (hint: string, required = false) => <Short name="batch" label="Batch number" hint={hint} value={p.batch} max={120} required={required} />;
  const safety = safetyFrom(hurtIn(store, p) ?? p);
  const home = departments(store).find((d) => d.code === p.department || d.name === p.department)?.code ?? null;

  return (
    <div className="split">
      <div>
        <PageHead
          eyebrow={
            <>
              A report · <Link href={`/report/${p.number}`}>{p.number}</Link>
            </>
          }
          title={
            <>
              Three answers, <em>and it has an owner.</em>
            </>
          }
        />
        <Said by={`${p.by}, ${p.job}. ${showTime(p.sent_at)}. It happened on ${showDate(p.happened_on)}${p.place ? `, ${p.place}` : ""}`}>{p.words}</Said>
        {p.photo_sha256 ? <ReportPhoto sha={p.photo_sha256} alt="The photo that was sent with it" /> : null}
        {notes.map((n) => (
          <div key={n.id}>
            <Said by={`Added by ${n.by}, ${showTime(n.at)}`}>{n.words}</Said>
            {n.harm ? <p className="late small">{HARM_SAID.yes.en}</p> : null}
            {n.photo_sha256 ? <ReportPhoto sha={n.photo_sha256} alt="A photo that was added" /> : null}
          </div>
        ))}
        <p className="small" style={{ marginTop: 12 }}>
          {p.no_product ? "It is not about a product" : p.product ? <><bdi>{p.product}</bdi>, {p.batch ? <>batch <bdi>{p.batch}</bdi></> : "batch not known"}</> : "The product is not said"}.{" "}
          <span className={p.harmed === "no" ? undefined : "late"}>
            {harmSaid(p).en}
            {p.who ? <>: <bdi>{p.who}</bdi></> : null}.
          </span>
          {p.harm_word ? <> They wrote “<bdi>{p.harm_word}</bdi>”, were asked, and said no.</> : null}
        </p>
        {before ? (
          <p className="note">
            <b>It was sorted before.</b> {WAY_SAID[before.way].name}, by {before.by}, {showTime(before.at)}{before.record ? `: ${before.record}, which ${before.state === "withdrawn" || before.state === "cancelled" ? "was withdrawn" : "has ended. Somebody has added to it since"}` : ". Somebody has added to it since"}.
          </p>
        ) : null}
        <SortForm
          action={sortReportAction.bind(null, p.number)}
          suggest={hasClaude() ? whatIsThisAction.bind(null, p.number) : null}
          seen={notes.length}
          ways={choices(pvAwaited(store, p) ? { ...WAY_SAID, answer: { ...WAY_SAID.answer, means: "Not yet: Pharmacovigilance has not answered about it." } } : WAY_SAID)}
          levels={choices(LEVEL_SAID)}
          guess={`It looks like ${WAY_SAID[guess.way].name.toLowerCase()}: ${guess.why}. You decide.`}
          title={titleOf(p)}
          joined={
            holding.length ? (
              <Pick name="joined" label="The earlier report" value={null} options={holding.map((r) => ({ value: r.number, label: `${r.number}, ${r.by}, ${showDate(cairoDay(r.sent_at))}: ${titleOf(r)}` }))} required />
            ) : (
              <Short name="joined" label="The number of the earlier report" hint={reports.length ? "Such as RPT-2026-001. It cannot be kept with those named here: they have ended, or this one tells of harm and they do not." : "Such as RPT-2026-001. None on this product or batch in twelve months."} max={20} required />
            )
          }
          boxes={{
            complaint: (
              <>
                {owner(people(store), "A Quality Approver who does not own it classifies it, decides it and closes it.")}
                <div className="row">
                  {product(true)}
                  {batch("Left empty when it is not known.")}
                </div>
                <div className="row">
                  <Pick name="fromKind" label="Who complains" value={complainerFrom(said) || null} options={options(COMPLAINERS)} required />
                  <Pick name="sample" label="Is there a sample?" value={null} options={options(SAMPLES)} required />
                </div>
                <Pick name="safety" label="Was anybody harmed, or did it not work?" value={safety || null} options={options(SAFETY)} hint={p.harmed === "no" ? "They said nobody was unwell or hurt. Any yes asks Pharmacovigilance." : "They said somebody was, or may have been. Pharmacovigilance is already asked."} required />
              </>
            ),
            deviation: (
              <>
                {owner(qualityPeople(store), "A person of Quality. A Quality Approver who does not own it classifies it.")}
                <Short name="against" label="What rule it departs from" hint="Such as QAS015, step 4, or the labelled storage condition." max={500} required />
                <div className="row">
                  <Pick name="department" label="The department where it happened" value={home} options={departments(store).map((d) => ({ value: d.code, label: d.name }))} required />
                  <Pick name="type" label="What kind" value={null} options={options(TYPES)} required />
                </div>
                <div className="if-excursion">
                  <div className="row">
                    <Short name="lasted" label="How long it lasted" hint="Such as 4 hours." max={120} />
                    <Short name="highest" type="number" label="The highest reading" />
                    <Short name="lowest" type="number" label="The lowest reading" />
                    <Short name="condition" label="The labelled storage condition" hint="Such as: Store below 25 °C." />
                  </div>
                </div>
                <Choose name="registered" label="Does it touch a registered detail of a product?" value="no" options={[{ value: "no", label: "No" }, { value: "yes", label: "Yes. Regulatory Affairs is consulted" }]} required />
                <div className="row">
                  {product(false)}
                  {batch("Only when it touches one. More are added on the record.")}
                </div>
                <div className="row">
                  <Pick name="hold" label="Is that batch held?" value={null} empty="Not known yet" options={options(HOLDS)} />
                  <Short name="holdNote" label="Where it is held, and how much" hint="Only when you know." max={500} />
                </div>
              </>
            ),
            nonconformance: (
              <>
                {owner(qualityPeople(store), "A person of Quality. Another one assesses it.")}
                <div className="row">
                  {product(true)}
                  {batch("As on the pack. More are added on the record.", true)}
                </div>
                <div className="row">
                  <Short name="quantity" type="number" label="How many are set apart" required />
                  <Short name="unit" label="Of what" value="packs" max={40} required />
                </div>
                <Short name="against" label="What it fails" hint="Such as: the approved artwork, or the storage condition on the label." max={500} required />
                <div className="row">
                  <Pick name="stage" label="Where it was found" value={null} options={options(STAGES)} required />
                  <Pick name="placed" label="Where it is now" hint="Labelled, and apart from what may be sold." value={null} options={options(PLACES)} required />
                </div>
              </>
            ),
          }}
        />
        <datalist id="sort-products">
          {products.map((x) => (
            <option key={x} value={x} />
          ))}
        </datalist>
      </div>
      <aside className="aside">
        <Section title="Before you decide">
          <ul className="lines">
            {q ? (
              <li>
                <b>Pharmacovigilance</b>
                <span className="t">{waits(q) ? `${q.opened_at ? `${q.opener} has it open. ` : "Asked, and not opened yet. "}You do not need to wait.` : q.answer_id && !q.by_hand ? `${answerSaid(q)}: ${q.answerer}.` : "Answered."}</span>
              </li>
            ) : null}
            {kept.map((r) => (
              <li key={r.number}>
                <Link href={`/report/${r.number}`}>{r.number}</Link>
                <span className="t">
                  <bdi>{withStop(titleOf(r))}</bdi> {r.by}, {showDate(cairoDay(r.sent_at))}. Kept with this one, and goes its way
                </span>
              </li>
            ))}
            {reports.map((r) => {
              const at = standingOf(store, r);
              return (
                <li key={r.number}>
                  <Link href={`/report/${r.number}`}>{r.number}</Link>
                  <span className="t">
                    <bdi>{withStop(titleOf(r))}</bdi> {r.by}, {showDate(cairoDay(r.sent_at))}. {at.waiting ? "Not sorted yet" : at.record ? at.record.number : "Answered"}
                  </span>
                </li>
              );
            })}
            {records.map((r) => (
              <li key={r.number}>
                <Link href={r.href}>{r.number}</Link>
                <span className="t">
                  <bdi>{r.title}</bdi>. {r.open ? "Open" : "Ended"}
                </span>
              </li>
            ))}
            {!reports.length && !records.length && !kept.length ? <li>{p.product || p.batch ? `Nothing else on this ${p.batch ? "batch" : "product"} in twelve months.` : "No product is named, so nothing near it was found."}</li> : null}
          </ul>
        </Section>
      </aside>
    </div>
  );
}
