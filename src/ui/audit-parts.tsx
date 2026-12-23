import Link from "next/link";
import type { ReactNode } from "react";
import { areas, auditors, choices, type Auditor, type YearFigures } from "@/lib/audit-plan";
import { GRADE_MEANS, GRADES, isInspection, monthName, type Audit, type AuditLine, type Finding, type Grade } from "@/lib/audit-record";
import { recordByNumber, seenRecord, type Kind } from "@/lib/quality-record";
import type { Db } from "@/lib/store/db";
import { MONTHS } from "@/lib/time";
import type { User } from "@/lib/users";
import type { Step } from "./bar";
import { Pick, type Option } from "./issue-forms";
import { Lines, Long, options, people, Short } from "./quality-forms";
import { day } from "./step-parts";
import { Table } from "./ui";

/** What the screens and the papers of an audit share (AU-01 to AU-12). Server components: no script reaches the browser from here. */

/** How far it has come, in a few points. */
export function roadOf(line: AuditLine): Step[] {
  const { step, standing } = line;
  const inspection = isInspection(line);
  const answered = standing.length ? (standing.every((f) => f.answered_at) ? standing.map((f) => f.answered_at as string).sort().at(-1) : null) : step("sent")?.at;
  const points: { label: string; at: string | null | undefined; line: string }[] = [
    inspection ? { label: "Announced", at: line.opened_at, line: "" } : { label: "Notice sent", at: step("notice")?.at, line: line.audit.plan_id ? `Planned for ${monthName(line.audit.month)}` : "10 working days before" },
    { label: inspection ? "Inspected" : "Audited", at: step("closing")?.at, line: "To the closing meeting" },
    { label: inspection ? "Report confirmed" : "Report approved", at: step("approved")?.at, line: inspection ? "As the Authority wrote it" : "Within 10 working days" },
    { label: "Answered", at: answered, line: inspection ? "By the day it set" : "Within 30 days" },
    { label: "Closed", at: line.closed_at, line: "By a Quality Approver" },
  ];
  const now = points.findIndex((p) => !p.at);
  return points.map((p, n) => ({ label: p.label, line: p.at ? day(p.at) : p.line, state: p.at ? "done" : n === now ? "now" : "next" }));
}

/** What each grade means, in the words of QAS011. */
export function GradeTable() {
  return (
    <Table
      rows={Object.keys(GRADES) as Grade[]}
      keyOf={(g) => g}
      empty=""
      columns={[
        { label: "Grade", width: "9.5rem", cell: (g) => <b>{GRADES[g]}</b> },
        { label: "What it means", cell: (g) => GRADE_MEANS[g] },
      ]}
    />
  );
}

/** "2 major, 1 minor", or "None". */
export const countGrades = (found: Pick<Finding, "grade">[]) => (Object.keys(GRADES) as Grade[]).map((g) => [g, found.filter((f) => f.grade === g).length] as const).filter(([, n]) => n).map(([g, n]) => `${n} ${GRADES[g].toLowerCase()}${g === "recommendation" && n > 1 ? "s" : ""}`).join(", ") || "None";

export const monthOptions: Option[] = MONTHS.map((label, n) => ({ value: n + 1, label }));
const called = (a: Pick<Auditor, "name" | "firm">) => (a.firm ? `${a.name}, ${a.firm}` : a.name);
export const auditorOptions = (store: Db): Option[] => auditors(store).filter((a) => a.active).map((a) => ({ value: a.id, label: called(a) }));
export const areaOptions = (store: Db): Option[] => areas(store).map((a) => ({ value: a.id, label: a.kind === "third" ? `${a.name} (third party)` : a.name }));

/** The approved auditors who may audit it, and why the others may not (AU-04). */
export function LeadPick({ store, a, name, label, but }: { store: Db; a: Pick<Audit, "area_department" | "auditee_id">; name: string; label: string; but: number[] }) {
  const all = choices(store, a).filter((x) => !but.includes(x.id));
  const barred = all.filter((x) => x.stop);
  return (
    <Pick
      name={name}
      label={label}
      value={null}
      options={all.filter((x) => !x.stop).map((x) => ({ value: x.id, label: called(x) }))}
      hint={barred.length ? `Not in the list: ${barred.map((x) => x.stop).join(" ")}` : undefined}
      required
    />
  );
}

/** What any audit says about itself from its first day: what it looks at, against what, where and when. */
export function ScopeFields({ store, now, inspection }: { store: Db; now?: Audit; inspection: boolean }) {
  return (
    <>
      <Long name="objectives" label={inspection ? "What the inspection covers" : "Scope and objectives"} hint={inspection ? undefined : "Such as: that every approval since the last audit was signed by the right person, in time."} value={now?.objectives} rows={3} max={3000} required />
      <Long name="criteria" label="What it is measured against" hint="The procedures, the agreements and the law." value={now?.criteria} rows={2} max={3000} required />
      <div className="row">
        <Pick name="auditee" label={inspection ? "Head of the area inspected" : "The auditee's head"} hint={inspection ? "Answers its findings." : "Is told, hears the findings and answers them."} value={now?.auditee_id ?? null} empty="Not chosen yet" options={people(store)} />
        <Short name="contact" label={inspection ? "The inspectors, and who else is told" : "Who else is told"} value={now?.contact} max={500} />
      </div>
      <div className="row">
        <Short name="startsOn" type="date" label="First day" value={now?.starts_on} />
        <Short name="endsOn" type="date" label="Last day" hint="Left empty, it takes one day." value={now?.ends_on} />
      </div>
    </>
  );
}

/** What one finding says (AU-06). */
export function FindingFields({ now, inspection, n }: { now?: Finding; inspection: boolean; /** Its place, when several are written on one page: an empty one is not read, so nothing in it is asked for here. */ n?: number }) {
  const one = n === undefined;
  const at = (name: string) => (one ? name : `${name}_${n}`);
  return (
    <>
      <Pick name={at("grade")} label="Grade" value={now?.grade ?? null} options={options(GRADES)} hint={inspection ? "As the Authority graded it." : one ? "What each one means is in the table above." : "What each one means is under Findings."} required={one} />
      <Long name={at("text")} label="What was found" hint="The facts, so that somebody who was not there understands them." value={now?.text} rows={2} required={one} />
      <Long name={at("evidence")} label="The evidence" hint="The record, the person or the place, and what was seen." value={now?.evidence} rows={2} required={one} />
      <Long name={at("requirement")} label="The requirement it breaks" hint="The procedure and its part, the agreement or the law. A recommendation breaks none." value={now?.requirement} rows={2} max={1000} />
      <Long name={at("disagreed")} label="What the auditee does not agree with" hint="Only when they said so. It stands in the report." value={now?.disagreed} rows={2} max={2000} />
    </>
  );
}

/** What a finding says, in lines. */
export const findingFacts = (f: Finding): [string, ReactNode][] => [
  ["What was found", <Lines key="t">{f.text}</Lines>],
  ["The evidence", <Lines key="e">{f.evidence}</Lines>],
  ...(f.requirement ? [["The requirement", <Lines key="r">{f.requirement}</Lines>] as [string, ReactNode]] : []),
  ...(f.disagreed ? [["The auditee does not agree", <Lines key="d">{f.disagreed}</Lines>] as [string, ReactNode]] : []),
];

/** Other records by their numbers: each opens for a person who may see it. */
export function Records({ store, user, kind, path, numbers }: { store: Db; user: User; kind: Kind; path: string; numbers: string[] }) {
  return numbers.map((n, i) => {
    const q = recordByNumber(store, n);
    return (
      <span key={n}>
        {i ? ", " : ""}
        {q && seenRecord(store, user, kind, q.id) ? <Link href={`${path}/${n}`}>{n}</Link> : n}
      </span>
    );
  });
}

const of = ([done, all]: [number, number]) => (all ? `${done} of ${all}` : "None due yet");
/** What the summary of a year counts (AU-10). */
export const figureFacts = (n: YearFigures): [string, ReactNode][] => [
  ["Planned audits done", `${n.done} of ${n.planned}${n.notDone.length ? `. Not yet: ${n.notDone.join(", ")}` : ""}`],
  ["Changes to the plan", `${n.changes}${n.withdrawn.length ? `. Withdrawn: ${n.withdrawn.join(", ")}` : ""}`],
  ["For-cause and follow-up audits", `${n.forCause} and ${n.followUps}`],
  ["Inspections by the Authority", String(n.inspections)],
  ["Findings", `${(Object.keys(GRADES) as Grade[]).map((g) => `${g === "recommendation" ? "recommendations" : GRADES[g].toLowerCase()} ${n.findings[g]}`).join(", ")}. ${n.closed} closed`],
  ["By area", n.byArea.length ? <Lines key="a">{n.byArea.map((a) => `${a.area}: ${a.findings} found, ${a.open} open`).join("\n")}</Lines> : "None"],
  ["CAPAs opened for them", `${n.capas.open} open, ${n.capas.closed} closed`],
  ["In time", `Notices ${of(n.notice)}. Reports ${of(n.report)}. Answers ${of(n.answers)}`],
  ["With something late", n.overdue.join(", ") || "None"],
];
