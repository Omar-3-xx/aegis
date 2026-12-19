import { CLASS_MEANS, CLASSES, DECISIONS, ORIGINS, productsKnown, TYPES, type BatchLine, type Deviation, type DevClass, type DvLine } from "@/lib/deviation";
import { isQuality, type QaRecord } from "@/lib/quality-record";
import { departments } from "@/lib/settings";
import type { Db } from "@/lib/store/db";
import { cairoMinute } from "@/lib/time";
import { getUser } from "@/lib/users";
import type { Step } from "./bar";
import { Optional, Pick } from "./issue-forms";
import { Choose, Long, options, people, Short } from "./quality-forms";
import { day, When } from "./step-parts";
import { Table } from "./ui";

/** What the screens and the paper of a deviation share (DV-01 to DV-12). Server components: no script reaches the browser from here. */

/** Only a person of Quality follows a deviation. */
const quality = (store: Db) => people(store).filter((o) => { const u = getUser(store, Number(o.value)); return u ? isQuality(u) : false; });
/** Each answer says what it means, so it reads on its own beside the question. */
const REGISTERED = [{ value: "no", label: "No, it touches no registered detail" }, { value: "yes", label: "Yes, it touches a registered detail" }];

/** DV-01: Part A, as the department writes it and corrects it until it is classified. A planned deviation asks what it is for and how it is kept safe. */
export function DeviationFields({ store, r, d, planned, asks }: { store: Db; r?: QaRecord; d?: Deviation; planned: boolean; asks: "new" | "facts" }) {
  return (
    <>
      <Short name="title" label={planned ? "What is to be done differently, in a few words" : "What happened, in a few words"} hint={planned ? "Such as: stock kept in the second store for one week." : "Such as: store temperature above 25 °C overnight."} value={r?.title} required />
      <Long name="details" label={planned ? "What is planned" : "What happened"} hint={planned ? "What departs from which procedure, where and for what." : "The facts, as found: what, where and how much. Not what you think caused it."} value={r?.details} rows={3} required />
      <div className="row">
        <Pick name="department" label={planned ? "The department that asks for it" : "The department where it happened"} value={r?.department ?? null} options={departments(store).map((x) => ({ value: x.code, label: x.name }))} required />
        <Pick name="type" label="What kind of deviation" value={d?.type ?? null} options={options(TYPES)} required />
      </div>
      <Short name="against" label="The procedure, specification or standard it departs from" hint="Such as QAS015, step 4, or the labelled storage condition." value={d?.against} max={500} required />
      <div className="if-excursion">
        <div style={{ display: "grid", gap: 12 }}>
          <p className="small muted" style={{ margin: 0 }}>For the excursion. These boxes are shown only when it is one.</p>
          <div className="row">
            <Short name="lasted" label="How long it lasted" hint="Such as 4 hours." value={d?.lasted} max={120} />
            <Short name="highest" type="number" label="The highest reading" value={d?.highest === null || d?.highest === undefined ? undefined : String(d.highest)} />
            <Short name="lowest" type="number" label="The lowest reading" value={d?.lowest === null || d?.lowest === undefined ? undefined : String(d.lowest)} />
          </div>
          <Short name="condition" label="The labelled storage condition" hint="Such as: Store below 25 °C." value={d?.condition} />
        </div>
      </div>
      {planned ? (
        <>
          <input type="hidden" name="origin" value="internal" />
          <input type="hidden" name="registered" value="no" />
          <Long name="reason_planned" label="Why it is needed" value={d?.reason} rows={2} required />
          <div className="row">
            <When name="startsAt" label="It is to start" hint="In Cairo time. It is approved before then." value={d?.starts_at ? cairoMinute(d.starts_at) : ""} />
            <Short name="lasts" label="How long it lasts, or which batches it covers" value={d?.lasts} required />
          </div>
          <Long name="controls" label="The controls that keep it safe while it lasts" value={d?.controls} rows={2} required />
          <Short name="finder" label="Who asks for it" hint="Name and job title." value={d?.finder} max={120} required />
          <Optional open={!!r?.own_ref} holds="another reference">
            <Short name="ownRef" label="Another reference" value={r?.own_ref} />
          </Optional>
        </>
      ) : (
        <>
          <Choose name="registered" label="Does it touch a registered detail of a product?" value={d ? (d.registered ? "yes" : "no") : "no"} options={REGISTERED} required />
          <div className="row">
            <Pick name="origin" label="Where it happened" value={d?.origin ?? "internal"} options={options(ORIGINS)} required />
            <When name="foundAt" label="It was found" hint="In Cairo time. It is reported the same day." value={d ? cairoMinute(d.found_at) : undefined} />
            <Short name="finder" label="Who found it" hint="Name and job title." value={d?.finder} max={120} required />
          </div>
          <div className="row if-outside">
            <Short name="maker" label="The manufacturer or supplier" hint="Where it happened." value={d?.maker} />
            <Short name="extRef" label="Their reference, or the safety case number" hint="Their deviation number, or the case in the safety database." value={d?.ext_ref} />
          </div>
          <Long name="immediate" label="What was done at once to make it safe" hint="Such as: the stock was held, the equipment stopped, the system locked." value={d?.immediate} rows={2} required />
          <Optional open={!!(d?.happened_on || r?.own_ref)} holds="the day it happened, another reference">
            <div className="row">
              <Short name="happenedOn" type="date" label="It happened on" hint="When it is known. Left empty, the day it was found." value={d?.happened_on} />
              <Short name="ownRef" label="Another reference" value={r?.own_ref} />
            </div>
          </Optional>
        </>
      )}
      {asks === "new" ? <Pick name="owner" label="Who follows it for Quality" hint="A person of Quality. A Quality Approver who does not own it classifies it and decides on its batches." value={null} options={quality(store)} required /> : null}
    </>
  );
}

/** A product chosen from those already in AEGIS, so that the same one is written the same way. */
function Product({ name, value, list, required }: { name: string; value?: string; list: string[]; required?: boolean }) {
  return (
    <label className="fld">
      <span>Product</span>
      <input name={name} list="dv-products" defaultValue={value ?? ""} maxLength={200} required={required} autoComplete="off" />
      <small>As registered.</small>
      <datalist id="dv-products">
        {list.map((p) => (
          <option key={p} value={p} />
        ))}
      </datalist>
    </label>
  );
}

/** One batch it touches. The new report shows one row and adds the next on request, up to four; more are added on the deviation itself. */
export function BatchFields({ store, no, b, required }: { store: Db; no?: number; b?: Pick<BatchLine, "product" | "batch" | "quantity" | "expiry">; required?: boolean }) {
  const n = no === undefined ? "" : `_${no}`;
  return (
    <div className="row">
      <Product name={`product${n}`} value={b?.product} list={productsKnown(store)} required={required} />
      <Short name={`batch${n}`} label="Batch number" value={b?.batch} max={120} required={required} />
      <Short name={`quantity${n}`} label="Quantity" hint="Such as 40 packs." value={b?.quantity} max={120} />
      <Short name={`expiry${n}`} label="Expiry" hint="Such as 06/2028." value={b?.expiry} max={7} />
    </div>
  );
}

/** What each class means, with Sato's own examples, as QAS006 gives them. */
export function ClassTable() {
  return (
    <Table
      rows={Object.keys(CLASSES) as DevClass[]}
      keyOf={(c) => c}
      empty=""
      columns={[
        { label: "Class", width: "7rem", cell: (c) => <b>{CLASSES[c]}</b> },
        { label: "When", cell: (c) => <>{CLASS_MEANS[c].means}<div className="small muted">Such as: {CLASS_MEANS[c].such}</div></> },
      ]}
    />
  );
}

export function DecisionTable() {
  return (
    <Table
      rows={Object.keys(DECISIONS) as (keyof typeof DECISIONS)[]}
      keyOf={(d) => d}
      empty=""
      columns={[
        { label: "Decision", width: "13rem", cell: (d) => <b>{DECISIONS[d].label}</b> },
        { label: "When", cell: (d) => DECISIONS[d].when },
      ]}
    />
  );
}

/** How far a deviation has come, in a few points. */
export function deviationRoad(line: DvLine): Step[] {
  const { dev, step } = line;
  const decided = line.batches.length && line.batches.every((b) => b.decision && b.decision.decision !== "hold") ? line.batches.map((b) => b.decision?.at ?? "").sort().at(-1) : line.batches.length ? null : (dev.planned ? step("carried_out") : step("report"))?.at;
  const points: { label: string; at: string | null | undefined; line: string }[] = dev.planned ? [
    { label: "Asked for", at: line.opened_at, line: "" },
    { label: "Approved", at: line.classes[0]?.at, line: "Before it starts" },
    { label: "Carried out", at: step("carried_out")?.at, line: "As approved" },
    { label: "Batches decided", at: decided, line: "By a Quality Approver" },
    { label: "Closed", at: line.closed_at, line: line.dueOn ? `By ${day(`${line.dueOn}T10:00:00.000Z`)}` : "" },
  ] : [
    { label: "Found", at: dev.found_at, line: "" },
    { label: "Reported", at: line.opened_at, line: "The same day" },
    { label: "Classified", at: line.classes[0]?.at, line: "Within 1 working day" },
    { label: "Investigated", at: step("report")?.at, line: "In proportion to its risk" },
    { label: "Corrected", at: step("corrected")?.at, line: "And its CAPA settled" },
    { label: "Batches decided", at: decided, line: "By a Quality Approver" },
    { label: "Closed", at: line.closed_at, line: line.dueOn ? `By ${day(`${line.dueOn}T10:00:00.000Z`)}` : "Within 15 or 30 days" },
  ];
  const now = points.findIndex((p) => !p.at);
  return points.map((p, k) => ({ label: p.label, line: p.at ? day(p.at) : p.line, state: p.at ? "done" : k === now ? "now" : "next" }));
}
