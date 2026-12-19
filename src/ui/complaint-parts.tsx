import {
  CHANNELS, CLASS_MEANS, CLASSES, COMPLAINERS, DEFECTS, KINDS, productsKnown, SAFETY, SAMPLES, type Complaint, type ComplaintClass, type ComplaintKind, type ComplaintLine,
} from "@/lib/complaint";
import type { QaRecord } from "@/lib/quality-record";
import type { Db } from "@/lib/store/db";
import type { Step } from "./bar";
import { Optional, Pick } from "./issue-forms";
import { Long, options, people, Short, Tick } from "./quality-forms";
import { day, When } from "./step-parts";
import { Table } from "./ui";

/** What the screens and the papers of a complaint share (CP-01 to CP-09). Server components: no script reaches the browser from here. */

export const productOf = (c: { product: string; strength: string }) => [c.product, c.strength].filter(Boolean).join(", ");

/**
 * CP-01: what a complaint says: the same words whether somebody passes it on, Quality logs it, or its facts are corrected.
 * Only what is needed to find the batch and to answer the person is asked for.
 */
export function ComplaintFields({ store, now, c, start, quality, asks }: {
  store: Db; now?: QaRecord; c?: Complaint; start?: { title: string; details: string }; quality: boolean;
  /** What is asked beside the facts: all of it when Quality opens one, its owner alone when Quality logs one. */
  asks: "all" | "owner" | "facts";
}) {
  const products = productsKnown(store);
  return (
    <>
      <Short name="title" label="What is wrong, in a few words" hint="Such as: tablets broken in the blister." value={now?.title ?? start?.title} required />
      <div className="row">
        <label className="fld">
          <span>Product</span>
          <input name="product" list="products" defaultValue={c?.product ?? ""} maxLength={200} required autoComplete="off" />
          <small>As on the pack. Choose it from the list when it is there.</small>
          <datalist id="products">
            {products.map((p) => (
              <option key={p} value={p} />
            ))}
          </datalist>
        </label>
        <Short name="batch" label="Batch number" hint="Left empty when it is not known." value={c?.batch} max={120} />
      </div>
      <Long name="details" label="The problem, in their words" hint="What they said, not what you think caused it. Never write a patient's name." value={now?.details ?? start?.details} max={5000} required />
      <div className="row">
        <Pick name="fromKind" label="Who complains" value={c?.from_kind ?? null} options={options(COMPLAINERS)} required />
        <Short name="fromName" label="Their name" hint="For a patient, a first name is enough." value={c?.from_name} />
        <Short name="fromContact" label="How to reach them" hint="They are told that it was received, and answered at the end." value={c?.from_contact} />
      </div>
      <Pick name="safety" label="Was anybody harmed, or did it not work?" value={c?.safety ?? null} options={options(SAFETY)} hint="Any yes also goes to Pharmacovigilance the same day." required />
      <div className="if-harm">
        <Long name="safetyDetail" label="What happened to the person" hint="Shown for a yes above." value={c?.safety_detail} rows={2} max={2000} />
      </div>
      <div className="row">
        <Pick name="sample" label="Is there a sample?" value={c?.sample ?? null} options={options(SAMPLES)} hint="Sealed in a bag with the date and who gave it. Nobody opens it, tests it or throws it away." required />
        <Pick name="channel" label="How it reached you" value={c?.channel ?? null} options={options(CHANNELS)} required />
        {asks === "all" ? <When name="receivedAt" label="It was received" hint="In Cairo time. Every limit counts from it." /> : null}
      </div>
      {quality && asks !== "facts" ? <Pick name="owner" label="Who follows it to its end" hint="A Quality Approver who does not own it classifies it, decides it and closes it." value={null} options={people(store)} required /> : null}
      <div className="fld">
        <span>Only when it is so</span>
        <div className="checks">
          <Tick name="urgent" checked={!!c?.urgent}>It may be dangerous: the wrong medicine or strength in the pack, contamination, or a pack that looks false. It is then classified the same day.</Tick>
        </div>
      </div>
      <Optional open={!!now} holds={quality ? `strength, expiry, where it was found, the manufacturer, their reference${asks === "all" ? ", who received it" : ""}` : "strength, expiry, where it was found"}>
        <div className="row">
          <Short name="strength" label="Strength" hint="Such as 500 mg." value={c?.strength} />
          <Short name="expiry" label="Expiry" hint="As on the pack, such as 06/2028." value={c?.expiry} max={7} />
        </div>
        <Short name="found" label="Where and when it was found" hint="Such as: on opening the pack, at a pharmacy in Giza, on 12 December." value={c?.found} max={500} />
        {quality ? (
          <div className="row">
            <Short name="maker" label="Manufacturer" value={c?.maker} />
            <Short name="ownRef" label="Their own reference" hint="The number the manufacturer, a distributor or the Authority gave it." value={now?.own_ref} />
          </div>
        ) : null}
        {quality && asks === "all" ? (
          <div className="row">
            <Pick name="receiver" label="Received by" value={null} empty="Me" options={people(store)} />
            <Short name="passedAt" type="datetime-local" label="It reached Quality" hint="Only when somebody else heard it. Left empty, it is now." />
          </div>
        ) : null}
      </Optional>
    </>
  );
}

/** The defects, under the kind each belongs to. */
export function DefectField({ value }: { value?: string }) {
  return (
    <label className="fld">
      <span>What is wrong</span>
      <select name="defect" defaultValue={value ?? ""} required>
        {value ? null : <option value="">Choose</option>}
        {(Object.keys(KINDS) as ComplaintKind[]).map((kind) => (
          <optgroup key={kind} label={KINDS[kind]}>
            {Object.entries(DEFECTS).filter(([, d]) => d.kind === kind).map(([key, d]) => (
              <option key={key} value={key}>
                {d.label}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
      <small>It gives the kind of complaint. The same defect on the same product within twelve months opens a CAPA.</small>
    </label>
  );
}

export function ClassTable() {
  return (
    <Table
      rows={Object.keys(CLASSES) as ComplaintClass[]}
      keyOf={(c) => c}
      empty=""
      columns={[
        { label: "Class", width: "6.4rem", cell: (c) => <b>{CLASSES[c]}</b> },
        { label: "What it means", cell: (c) => CLASS_MEANS[c].means },
        { label: "Such as", width: "46%", cell: (c) => CLASS_MEANS[c].such },
      ]}
    />
  );
}

/** How far it has come, in a few points. */
export function roadOf(line: ComplaintLine): Step[] {
  const { complaint: c, step } = line;
  const points: { label: string; at: string | null | undefined; line: string }[] = [
    { label: "Received", at: c.received_at, line: "" },
    { label: "Classified", at: line.classes[0]?.at, line: c.logged_at ? "By its risk" : "First Quality logs it" },
    { label: "Investigated", at: step("report")?.at, line: "Within 30 days" },
    { label: "Decided", at: line.decisions[0]?.at, line: "By a Quality Approver" },
    { label: "Answered", at: step("replied")?.at, line: "Within 5 working days" },
    { label: "Closed", at: line.closed_at, line: "By a Quality Approver" },
  ];
  const now = points.findIndex((p) => !p.at);
  return points.map((p, n) => ({ label: p.label, line: p.at ? day(p.at) : p.line, state: p.at ? "done" : n === now ? "now" : "next" }));
}

export const kindAndClass = (line: { class: ComplaintLine["class"] }) => (line.class ? `${KINDS[line.class.kind]}, ${CLASSES[line.class.class]}` : "Not classified yet");
