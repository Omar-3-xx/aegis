import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { actionsOfRecord, evidenceOf, recordByNumber, recordHref, seenRecord } from "@/lib/quality-record";
import {
  CLASS_MEANS, CLASSES, closeMissing, countsOf, CUSTOMERS, dutyWith, gapsOf, HAZARD, HAZARD_KEYS, keptUntil, LEVELS, PAPERS, papersOf, recallLine, SOURCES, stepLabel, TYPES, type PaperForm,
} from "@/lib/recall";
import { PARTS } from "@/lib/quality-steps";
import { contacts } from "@/lib/recall-contacts";
import { showDate, showTime } from "@/lib/time";
import { db, requireUser } from "@/server/context";
import { Section, TitleBlock } from "@/ui/bar";
import { PrintButton } from "@/ui/client";
import { ChoosePaper } from "@/ui/choose-paper";
import { Lines } from "@/ui/quality-forms";
import { BalanceTable, number, productOf } from "@/ui/recall-parts";
import { Blank, Clock, clock, Sign, Written } from "@/ui/step-parts";
import { Facts, PrintHead, Table } from "@/ui/ui";
import { recordRecallPrint } from "../../actions";

export const metadata = { title: "Recall form" };

/** RC-10: the four forms of QAS010, filled from the record: the Recall Record, the Withdrawal Notice, the Reconciliation and the Mock Recall Report. */
export default async function RecallPaper({ params, searchParams }: { params: Promise<{ number: string }>; searchParams: Promise<{ form?: string; customer?: string }> }) {
  const user = await requireUser();
  const store = db();
  const named = recordByNumber(store, decodeURIComponent((await params).number));
  const found = named ? seenRecord(store, user, "recall", named.id) : null;
  if (!found) notFound();
  const r = recallLine(store, found);
  const c = r.recall;
  const asked = await searchParams;
  const form = papersOf(r).find((p) => p === asked.form) as PaperForm | undefined;
  // An address with no form asks which of this recall's papers; a form it does not have is not here.
  if (!asked.form) return <ChoosePaper what="paper" of={`${r.number}, ${productOf(c)}`} choices={papersOf(r).map((p) => ({ href: `${recordHref(r)}/paper?form=${p}`, label: PAPERS[p].name, note: PAPERS[p].code }))} back={{ href: recordHref(r), label: "Back to the recall" }} />;
  if (!form) notFound();
  const customer = form === "notice" ? r.customers.find((x) => x.id === Number(asked.customer)) : undefined;
  const { name, code } = PAPERS[form];
  const told = r.duties.find((d) => d.key === "told");
  const finish = r.duties.find((d) => d.key === "reconciled")?.due ?? null;
  const batches = r.batches.map((b) => `${b.batch}${b.expiry ? `, expiry ${b.expiry}` : ""}`).join("; ");

  return (
    <div className="qa-form">
      <PrintHead title={`${name}, ${r.number}`} by={user.name} />
      <div className="acts noprint" style={{ marginBottom: 14 }}>
        <PrintButton record={recordRecallPrint.bind(null, r.id, form, customer?.name ?? "")} />
        <Link href={recordHref(r, form === "notice" ? "customers" : form === "reconciliation" ? "quantities" : "")}>Back to the recall</Link>
      </div>
      <TitleBlock
        cells={[
          ["Form", code],
          ["Recall", r.number],
          ["Kind", TYPES[c.type]],
          ["Class", r.decision?.class ? CLASSES[r.decision.class] : c.type === "voluntary" && !r.decision ? "Not decided" : "None"],
        ]}
      />
      {form === "record" ? <Record /> : form === "notice" ? <Notice /> : form === "reconciliation" ? <Reconciliation /> : <Mock />}
      {form === "notice" ? null : <Sign of={["Coordinator: name, signature and date", "QA Manager: name, signature and date"]} />}
      <p className="small muted" style={{ marginTop: 18 }}>Every time is Cairo time. {form === "notice" ? "" : "Paper period: the signed paper original is the official record."}</p>
    </div>
  );

  function Product(): [string, ReactNode][] {
    return [["Product", productOf(c)], ["Batches", batches], ["Manufacturer", c.maker]];
  }

  // ── QAS010-F01 ──

  function Record() {
    const { steps, capa } = r.closed_at || r.state === "hazard" ? { steps: [], capa: null } : closeMissing(r);
    const kept = keptUntil(r);
    return (
      <>
        <Section title={`${name}: the Facts`}>
          <Facts
            items={[
              ["Title", r.title],
              ...Product(),
              ["What is wrong", <Lines key="d">{r.details}</Lines>],
              ["Source", `${SOURCES[c.source]}${c.source_ref ? `, ${c.source_ref}` : ""}. Found on ${showDate(c.found_on)}`],
              ...(c.letter_at ? [["The Authority's letter", `${c.letter_ref}, ${showTime(c.letter_at)}`] as [string, ReactNode]] : []),
              ["Packs", r.batches.map((b) => `${b.batch}: ${number(b.made)} made, ${number(b.released)} released`).join("; ")],
              ["Coordinator", r.owner],
              ["Team", r.team.map((m) => `${m.name} (${PARTS[m.part]})`).join(", ")],
            ]}
          />
        </Section>
        {c.type === "voluntary" ? (
          <Section title="The Hazard">
            <Facts items={HAZARD_KEYS.map((k) => [HAZARD[k], c.hazard[k] ? <Lines key={k}>{c.hazard[k]}</Lines> : ""])} />
          </Section>
        ) : null}
        {c.type === "falsified" ? null : (
          <Section title="The Decision">
            <Table
              rows={r.decisions}
              keyOf={(d) => d.no}
              empty="It is not decided yet."
              columns={[
                { label: "On", width: "20%", cell: (d) => clock(d.at) },
                { label: "Decision", cell: (d) => <><b>{d.class ? `Recall, ${CLASSES[d.class]}` : "No recall"}</b>{d.level ? <div>{LEVELS[d.level]}</div> : null}<div className="small"><Lines>{d.reason}</Lines></div></> },
                { label: "Limits", width: "20%", cell: (d) => (d.recall ? `Told within ${d.tell_hours} hours, finished within ${d.done_days} days` : "") },
                { label: "By", width: "24%", cell: (d) => (d.by_authority ? `The Authority, ${d.ref}` : `${d.by}, with ${d.ceo}`) },
              ]}
            />
          </Section>
        )}
        <Section title="Limits and When They Were Met">
          <Clock duties={r.duties} who={(d) => dutyWith(r, d).who} />
        </Section>
        <Section title="Notices, Recovery and Investigation">
          <Written events={r.events} label={(e) => stepLabel(e.kind)} whom={(e) => (e.customer_id ? <div>{r.customers.find((x) => x.id === e.customer_id)?.name}</div> : null)} until="To be destroyed by" />
        </Section>
        {c.type === "falsified" ? null : (
          <Section title="Quantities">
            <BalanceTable line={r} />
          </Section>
        )}
        <Section title="Disposal and Closure">
          <Facts
            items={[
              ...(c.type === "falsified" ? [] : [["Stock destroyed", r.step("destroyed") ? `${showTime(r.step("destroyed")!.at)}. ${r.step("destroyed")!.detail}` : r.step("reconciled") && !r.toDestroy ? "Nothing came back to destroy" : "Not yet"] as [string, ReactNode]]),
              ["CAPA", r.capas.join(", ") || "None yet"],
              ["Documents", evidenceOf(store, r.id).map((d) => d.title).join("; ") || "None"],
              ...(r.closed_at ? [["Closed", `${r.closer}, ${showTime(r.closed_at)}`], ["Conclusion", <Lines key="x">{r.conclusion}</Lines>]] as [string, ReactNode][] : [["Still to do", [...steps, ...(capa ? [capa] : [])].join("; ") || "Its decision"]] as [string, ReactNode][]),
              ...(kept ? [["Kept until", showDate(kept)] as [string, ReactNode]] : []),
            ]}
          />
        </Section>
      </>
    );
  }

  // ── QAS010-F02: to one customer, or to whoever it is given ──

  function Notice() {
    const down = c.type === "falsified" || r.decision?.level !== "distributors";
    const desk = contacts(store).filter((k) => k.kind === "sato");
    const falsified = c.type === "falsified";
    return (
      <>
        <Section title={<>{name}: stop selling this {falsified ? "product" : "batch"} <em>now</em></>}>
          <Facts
            items={[
              ["To", customer ? `${customer.name}${customer.person ? `, ${customer.person}` : ""}` : <Blank key="to" />],
              ["From", "Sato Pharma, Quality Assurance"],
              ...Product(),
              [falsified ? "What is falsified" : "What is wrong", <Lines key="d">{r.details}</Lines>],
              ...(r.decision?.class ? [["How serious it is", `${CLASSES[r.decision.class]}. ${CLASS_MEANS[r.decision.class]}`] as [string, ReactNode]] : []),
              ...(c.letter_at ? [["Directed by", `The Egyptian Drug Authority, ${c.letter_ref}`] as [string, ReactNode]] : []),
            ]}
          />
        </Section>
        <Section title="What to Do">
          <ol className="do">
            <li>Stop selling and supplying it at once{r.batches.length && !falsified ? ", for the batches above" : ""}.</li>
            <li>Take every pack off the shelf. Keep it apart, locked and marked {falsified ? "FALSIFIED" : "RECALLED"}.</li>
            {down ? <li>Tell everyone you supplied it to, your branches included{told?.due && !customerLate() ? <>, by <b>{clock(told.due)}</b></> : ", at once"}.</li> : null}
            <li>Fill in the slip below and send it back to us today, even if you hold none.</li>
            <li>{falsified ? "Keep the packs for the inspectors. Do not return or destroy them." : <>Return every pack to Sato Pharma{finish ? <>, in time for us to finish by <b>{clock(finish)}</b></> : null}. Do not destroy any yourself.</>}</li>
          </ol>
          <Facts items={[["Call us at any hour", desk.length ? <Lines key="c">{desk.map((k) => `${k.person}, ${k.phone}${k.email ? `, ${k.email}` : ""}`).join("\n")}</Lines> : <b key="n" style={{ color: "var(--sig)" }}>No number of Sato is in the recall contacts yet. Add one before this goes out.</b>]]} />
          <Sign of={["QA Manager, Sato Pharma: name and signature", "Date and time"]} />
        </Section>
        <div className="slip">
          <p className="cut">Keep the notice, and send this part back</p>
          <Section title="Reply Slip" count={r.number}>
            <p>We received this notice. We stopped supplying the {falsified ? "product" : "batch"} and keep our stock apart.</p>
            <table className="t">
              <colgroup><col style={{ width: "34%" }} /><col /><col /><col /></colgroup>
              <thead><tr><th scope="col">Batch</th><th scope="col">Packs received</th><th scope="col">Packs held now</th><th scope="col">Packs sold</th></tr></thead>
              <tbody>
                {(r.batches.length ? r.batches : [{ id: 0, batch: "" }]).map((b) => (
                  <tr key={b.id}><td data-label="Batch"><b>{b.batch}</b></td><td data-label="Packs received">&nbsp;</td><td data-label="Packs held now">&nbsp;</td><td data-label="Packs sold">&nbsp;</td></tr>
                ))}
              </tbody>
            </table>
            <Sign of={[customer ? `Stamp of ${customer.name}` : "Company, with its stamp", "Name and signature", "Date and time"]} />
          </Section>
        </div>
      </>
    );
  }

  function customerLate() {
    return !!told?.due && told.due < new Date().toISOString();
  }

  // ── QAS010-F03 ──

  function Reconciliation() {
    const done = r.step("reconciled");
    const gaps = gapsOf(r);
    return (
      <>
        <Section title={name}>
          <Facts items={[...Product(), ["To be finished by", finish ? showTime(finish) : ""]]} />
        </Section>
        <Section title="The Balance">
          <BalanceTable line={r} />
        </Section>
        <Section title="Each Customer">
          <Counts all={false} />
        </Section>
        {countsOf(store, r.id, true).length > r.counts.length ? (
          <Section title="Every Count, Day by Day">
            <Counts all />
          </Section>
        ) : null}
        <Section title="Approval">
          <Facts
            items={[
              ["What does not add up", gaps.length ? <Lines key="g">{gaps.join("\n")}</Lines> : r.counts.length ? "Nothing: every pack is accounted for" : "Nothing is counted yet"],
              ["What explains it", done ? <Lines key="e">{done.detail || "Nothing to explain"}</Lines> : "Not approved yet"],
              ["Approved by", done ? `${done.by}, ${showTime(done.at)}` : "Not approved yet"],
            ]}
          />
        </Section>
      </>
    );
  }

  function Counts({ all }: { all: boolean }) {
    const who = new Map(r.customers.map((x) => [x.id, x]));
    const batch = new Map(r.batches.map((b) => [b.id, b.batch]));
    return (
      <Table
        rows={all ? countsOf(store, r.id, true) : r.counts}
        keyOf={(x) => x.id}
        empty="Nothing is counted yet."
        columns={[
          ...(all ? [{ label: "Counted", width: "17%", cell: (x: { at: string }) => clock(x.at) }] : []),
          { label: "Customer", cell: (x) => <><b>{who.get(x.customer_id)?.name}</b>{all ? null : <div className="small muted">{CUSTOMERS[who.get(x.customer_id)!.kind]}</div>}{x.note ? <div className="small"><Lines>{x.note}</Lines></div> : null}</> },
          { label: "Batch", width: "14%", cell: (x) => batch.get(x.batch_id) },
          { label: "Sent", width: "9%", cell: (x) => number(x.sent) },
          { label: "Recovered", width: "12%", cell: (x) => number(x.recovered) },
          { label: "Still held", width: "10%", cell: (x) => number(x.held) },
          { label: "Sold or used", width: "11%", cell: (x) => number(x.used) },
          { label: "Not known", width: "10%", cell: (x) => number(x.sent - x.recovered - x.held - x.used) },
        ]}
      />
    );
  }

  // ── QAS010-F04 ──

  function Mock() {
    const done = r.step("mock_done");
    const took = done && c.started_at ? Math.round((Date.parse(done.at) - Date.parse(c.started_at)) / 60_000) : null;
    const gaps = gapsOf(r);
    const actions = r.capas.flatMap((n) => {
      const q = recordByNumber(store, n);
      return q ? actionsOfRecord(store, q.id).filter((a) => a.status !== "withdrawn").map((a) => `${n} C${a.no}: ${a.text}`) : [];
    });
    return (
      <>
        <Section title={name}>
          <Facts
            items={[
              ...Product(),
              ["What was rehearsed", <Lines key="d">{r.details}</Lines>],
              ["Started", showTime(c.started_at)],
              ["Batch traced", done ? showTime(done.at) : "Not yet"],
              ["Time taken", took === null ? "Not yet" : `${Math.floor(took / 60)} hours ${took % 60} minutes. The target is 24 hours${took <= 24 * 60 ? ", and it was met" : ", and it was not met"}`],
              ["Coordinator", r.owner],
            ]}
          />
        </Section>
        <Section title="Everyone Traced">
          <Table
            rows={r.customers}
            keyOf={(x) => x.id}
            empty="Nobody is listed yet."
            columns={[
              { label: "Customer", cell: (x) => <><b>{x.name}</b><div className="small muted">{CUSTOMERS[x.kind]}</div></> },
              { label: "Contact reached", width: "24%", cell: (x) => (r.step("reached", x.id) ? clock(r.step("reached", x.id)!.at) : "Not yet") },
              { label: "Packs sent", width: "16%", cell: (x) => number(sum(x.id, "sent")) },
              { label: "Found", width: "16%", cell: (x) => number(sum(x.id, "held") + sum(x.id, "used")) },
            ]}
          />
        </Section>
        <Section title="The Balance">
          <BalanceTable line={r} />
        </Section>
        <Section title="What It Showed">
          <Facts
            items={[
              ["What does not add up", gaps.length ? <Lines key="g">{gaps.join("\n")}</Lines> : r.counts.length ? "Nothing: every pack is accounted for" : "Nothing is counted yet"],
              ["The gaps found", done ? <Lines key="f">{done.detail || "None"}</Lines> : "Not yet"],
              ["CAPA", r.capas.join(", ") || "None"],
              ...(actions.length ? [["Its actions", <Lines key="a">{actions.join("\n")}</Lines>] as [string, ReactNode]] : []),
              ...(r.closed_at ? [["Closed", `${r.closer}, ${showTime(r.closed_at)}`], ["Conclusion", <Lines key="x">{r.conclusion}</Lines>]] as [string, ReactNode][] : []),
            ]}
          />
        </Section>
      </>
    );
  }

  function sum(id: number, key: "sent" | "held" | "used") {
    return r.counts.filter((x) => x.customer_id === id).reduce((n, x) => n + x[key], 0);
  }
}
