import {
  DISPOSITIONS, PLACES, STAGE_EXAMPLES, STAGES, type NcLine, type Report, type Stage, type StockLine,
} from "@/lib/nonconformance";
import { isQuality, type QaRecord } from "@/lib/quality-record";
import { batchName, makersKnown, productsKnown, type Batch, type ReleaseLine } from "@/lib/release";
import type { Db } from "@/lib/store/db";
import { cairoMinute } from "@/lib/time";
import { getUser } from "@/lib/users";
import type { Step } from "./bar";
import { Optional, Pick } from "./issue-forms";
import { Long, options, people, Short } from "./quality-forms";

/** Only a person of Quality follows a release or a non-conformance report. */
const quality = (store: Db) => people(store).filter((o) => { const u = getUser(store, Number(o.value)); return u ? isQuality(u) : false; });
import { day, When } from "./step-parts";
import { Table } from "./ui";

/** What the screens and the papers of a batch release and of a non-conformance report share (RL-01 to RL-12). Server components: no script reaches the browser from here. */

export const productOf = (b: { product: string; strength: string; form?: string; pack?: string }) => [b.product, b.strength, b.form, b.pack].filter(Boolean).join(", ");
export const quantityOf = (n: number, unit: string) => `${n.toLocaleString("en")} ${unit}`;

/** A product chosen from those already in AEGIS, so that the same one is written the same way. */
function Known({ name, label, hint, value, list, required, max = 200 }: { name: string; label: string; hint: string; value?: string; list: string[]; required?: boolean; max?: number }) {
  return (
    <label className="fld">
      <span>{label}</span>
      <input name={name} list={`${name}-known`} defaultValue={value ?? ""} maxLength={max} required={required} autoComplete="off" />
      <small>{hint}</small>
      <datalist id={`${name}-known`}>
        {list.map((p) => (
          <option key={p} value={p} />
        ))}
      </datalist>
    </label>
  );
}

/** RL-01: what a delivery is, as the store enters it and as its facts are corrected. */
export function BatchFields({ store, r, b, asks }: { store: Db; r?: QaRecord; b?: Batch; asks: "new" | "facts" }) {
  return (
    <>
      <div className="row">
        <Known name="product" label="Product" hint="As registered. Choose it from the list when it is there." value={b?.product} list={productsKnown(store)} required />
        <Short name="strength" label="Strength" hint="Such as 500 mg." value={b?.strength} />
      </div>
      <div className="row">
        <Short name="form" label="Dosage form" hint="Such as film-coated tablets." value={b?.form} />
        <Short name="pack" label="Pack size" hint="Such as 2 blisters of 10." value={b?.pack} />
        <Known name="maker" label="Manufacturer" hint="The contract manufacturer that made it." value={b?.maker} list={makersKnown(store)} required />
      </div>
      <div className="row">
        <Short name="batch" label="Batch number" value={b?.batch} max={120} required />
        <Short name="quantity" type="number" label="Quantity received" hint="In whole units." value={b ? String(b.quantity) : undefined} required />
        <Short name="unit" label="Unit" hint="Such as packs, or cartons of 50." value={b?.unit ?? "packs"} max={40} required />
      </div>
      <div className="row">
        <Short name="madeOn" label="Manufactured" hint="As on the pack, such as 06/2026." value={b?.made_on} max={7} />
        <Short name="expiry" label="Expiry" hint="As on the pack, such as 06/2028." value={b?.expiry} max={7} required />
        <When name="arrivedAt" label="It arrived" hint="In Cairo time. The receipt is checked the same day." value={b ? cairoMinute(b.arrived_at) : undefined} />
      </div>
      <div className="row">
        <Short name="deliveryRef" label="Delivery note" hint="Its number, as the manufacturer wrote it." value={b?.delivery_ref} />
        {asks === "new" ? <Pick name="owner" label="Who follows it for Quality" hint="A person of Quality. They complete the checklist; the QA Manager, or the QA delegate, decides." value={null} options={quality(store)} required /> : null}
      </div>
      <Optional open={!!r?.own_ref}>
        <Short name="ownRef" label="Another reference" hint="The order number, or the manufacturer's own reference for the delivery." value={r?.own_ref} />
      </Optional>
    </>
  );
}

/** How far a release has come, in a few points. */
export function releaseRoad(line: ReleaseLine): Step[] {
  const { batch: b, step } = line;
  const decided = line.decisions.find((d) => d.decision !== "held");
  const points: { label: string; at: string | null | undefined; line: string }[] = [
    { label: "Received", at: b.arrived_at, line: "" },
    { label: "Receipt checked", at: b.receipt_at, line: "The same day" },
    { label: "Batch file", at: step("file_complete")?.at, line: "From the manufacturer" },
    { label: "Checklist", at: b.checked_at ?? (decided ? decided.at : null), line: "Within 3 working days" },
    { label: line.state === "rejected" ? "Rejected" : "Released", at: decided?.at, line: "Within 2 working days" },
    { label: "In stock", at: b.stocked_at, line: "On the signed certificate" },
    { label: "Closed", at: line.closed_at, line: "" },
  ];
  const shown = line.state === "rejected" ? points.filter((p) => p.label !== "In stock") : points;
  const now = shown.findIndex((p) => !p.at);
  return shown.map((p, n) => ({ label: p.label, line: p.at ? day(p.at) : p.line, state: p.at ? "done" : n === now ? "now" : "next" }));
}

export const batchTitle = (line: Pick<ReleaseLine, "batch">) => `${batchName(line.batch)}, ${quantityOf(line.batch.quantity, line.batch.unit)}`;

// ── Non-conformance ──

/** RL-09: what was found, as whoever found it reports it and as its owner corrects it. */
export function ReportFields({ store, r, n, release, start, asks }: { store: Db; r?: QaRecord; n?: Report; release?: string; start?: Pick<Report, "product" | "strength" | "maker">; asks: "new" | "facts" }) {
  return (
    <>
      <Short name="title" label="What is wrong, in a few words" hint="Such as: cartons crushed on arrival." value={r?.title} required />
      <div className="row">
        <Pick name="stage" label="Where it was found" value={n?.stage ?? null} options={options(STAGES)} required />
        <Pick name="placed" label="Where the stock was put" value={n?.placed ?? null} options={options(PLACES)} hint="Labelled Not for sale. A suspected falsified product is locked away." required />
      </div>
      <div className="row">
        <Known name="product" label="Product" hint="As registered. Choose it from the list when it is there." value={n?.product ?? start?.product} list={productsKnown(store)} required />
        <When name="foundAt" label="It was found" hint="In Cairo time. It is reported the same working day." value={n ? cairoMinute(n.found_at) : undefined} />
      </div>
      <Long name="failed" label="What failed" hint="What you saw, not what you think caused it." value={n?.failed} rows={3} required />
      <Short name="against" label="The requirement it fails" hint="Its specification, registration, packaging, storage conditions, documents or the quality agreement." value={n?.against} max={500} required />
      <Optional open={!!(n?.strength || n?.maker || n?.release || n?.links || r?.own_ref || release || start?.strength || start?.maker)} holds="strength, manufacturer, its batch release, linked records, another reference">
        <div className="row">
          <Short name="strength" label="Strength" value={n?.strength ?? start?.strength} />
          <Known name="maker" label="Manufacturer" hint="When it is known." value={n?.maker ?? start?.maker} list={makersKnown(store)} />
          <Short name="releaseNumber" label="Its batch release" hint="Such as BR-2026-001, when the batch is in the release register." value={n?.release ?? release} max={20} />
        </div>
        <div className="row">
          <Short name="links" label="The deviation, complaint or recall it is linked to" value={n?.links} max={500} />
          <Short name="ownRef" label="Another reference" hint="Such as the manufacturer's own." value={r?.own_ref} />
        </div>
      </Optional>
      {asks === "new" ? <Pick name="owner" label="Who follows it for Quality" hint="A person of Quality. A Quality Approver who does not own it assesses it and decides on the stock." value={null} options={quality(store)} required /> : null}
    </>
  );
}

/** One batch set apart. The new report shows one row and adds the next on request, up to four; more are added on the report itself. */
export function StockFields({ no, s, required }: { no?: number; s?: Pick<StockLine, "batch" | "quantity" | "unit" | "expiry">; required?: boolean }) {
  const n = no === undefined ? "" : `_${no}`;
  return (
    <div className="row">
      <Short name={`batch${n}`} label="Batch number" value={s?.batch} max={120} required={required} />
      <Short name={`quantity${n}`} type="number" label="Quantity set apart" value={s ? String(s.quantity) : undefined} required={required} />
      <Short name={`unit${n}`} label="Unit" value={s?.unit ?? "packs"} max={40} required={required} />
      <Short name={`expiry${n}`} label="Expiry" hint="Such as 06/2028." value={s?.expiry} max={7} />
    </div>
  );
}

/** What each stage means, with examples, as QAS012 gives them. */
export function StageTable() {
  return (
    <Table
      rows={Object.keys(STAGES) as Stage[]}
      keyOf={(s) => s}
      empty=""
      columns={[
        { label: "Where", width: "11rem", cell: (s) => <b>{STAGES[s]}</b> },
        { label: "Such as", cell: (s) => STAGE_EXAMPLES[s] },
      ]}
    />
  );
}

export function DispositionTable() {
  return (
    <Table
      rows={Object.keys(DISPOSITIONS) as (keyof typeof DISPOSITIONS)[]}
      keyOf={(d) => d}
      empty=""
      columns={[
        { label: "Disposition", width: "13rem", cell: (d) => <b>{DISPOSITIONS[d].label}</b> },
        { label: "When", cell: (d) => DISPOSITIONS[d].when },
      ]}
    />
  );
}

/** How far a report has come, in a few points. */
export function reportRoad(line: NcLine): Step[] {
  const { report: n, step } = line;
  const points: { label: string; at: string | null | undefined; line: string }[] = [
    { label: "Found", at: n.found_at, line: "" },
    { label: "Reported", at: line.opened_at, line: "The same working day" },
    { label: "Assessed", at: n.assessed_at, line: "By a Quality Approver" },
    { label: "Investigated", at: step("report")?.at, line: "In proportion to its risk" },
    { label: "Decided", at: line.dispositions[0]?.at, line: "Within 30 days" },
    { label: "Carried out", at: step("done")?.at, line: "With its evidence" },
    { label: "Closed", at: line.closed_at, line: "By a Quality Approver" },
  ];
  const now = points.findIndex((p) => !p.at);
  return points.map((p, k) => ({ label: p.label, line: p.at ? day(p.at) : p.line, state: p.at ? "done" : k === now ? "now" : "next" }));
}
