import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import type { ReactNode } from "react";
import { auditsOfPlan, changesOf, EVERY_SAID, LEVELS, planMissing, planOf, plans, ratingsOf } from "@/lib/audit-plan";
import { monthName, PLAN_PAPER, readsProgramme } from "@/lib/audit-record";
import { STATES } from "@/lib/quality-record";
import { showDate, showTime } from "@/lib/time";
import { db, requireUser } from "@/server/context";
import { AUDITS } from "@/server/modules";
import { Section, TitleBlock } from "@/ui/bar";
import { PrintButton } from "@/ui/client";
import { Lines } from "@/ui/quality-forms";
import { ChoosePaper } from "@/ui/choose-paper";
import { Sign } from "@/ui/step-parts";
import { Facts, PrintHead, Table } from "@/ui/ui";
import { recordPlanPrint } from "../../actions";

export const metadata = { title: "Yearly Audit Plan form" };

/** AU-11: QAS011-F01, the Yearly Audit Plan, in its four parts. It is printed for the signature of the Chief Executive Officer. */
export default async function PlanPaper({ searchParams }: { searchParams: Promise<{ year?: string }> }) {
  const user = await requireUser();
  if (!readsProgramme(user)) redirect(AUDITS);
  const store = db();
  const asked = (await searchParams).year;
  // An address with no year asks which plan; a year with no plan is not here.
  if (!asked) return <ChoosePaper what="plan" of={PLAN_PAPER.name} choices={plans(store).map((p) => ({ href: `${AUDITS}/plan/paper?year=${p.year}`, label: `${PLAN_PAPER.name} ${p.year}`, note: p.approved_at ? "Approved" : "Not approved yet" }))} back={{ href: `${AUDITS}/plan`, label: "Back to the plan" }} />;
  const year = Number(asked);
  const plan = planOf(store, year);
  if (!plan) notFound();
  const ratings = ratingsOf(store, plan.id);
  const audits = auditsOfPlan(store, plan.id);
  const changes = changesOf(store, plan.id);
  const missing = plan.approved_at ? [] : planMissing(store, plan);

  return (
    <div className="qa-form">
      <PrintHead title={`${PLAN_PAPER.name} ${year}`} by={user.name} />
      <div className="acts noprint" style={{ marginBottom: 14 }}>
        <PrintButton record={recordPlanPrint.bind(null, year)} />
        <Link href={`${AUDITS}/plan?year=${year}`}>Back to the plan</Link>
      </div>
      <TitleBlock cells={[["Form", PLAN_PAPER.code], ["Year", year], ["Written by", plan.writer], ["Status", plan.approved_at ? "Approved" : "Not approved yet"]]} />
      {missing.length ? <p className="note"><b>It is not complete.</b> It still needs: {missing.join("; ")}.</p> : null}

      <Section title={`${PLAN_PAPER.name}, Part A: Risk Assessment`}>
        <Table
          rows={ratings}
          keyOf={(g) => g.area_id}
          empty="No area has its risk yet."
          columns={[
            { label: "Area", width: "26%", cell: (g) => <><b>{g.area}</b>{g.kind === "third" ? " (third party)" : ""}</> },
            { label: "Risk", width: "15%", cell: (g) => <>{LEVELS[g.level]}<div className="small">{EVERY_SAID[g.level]}</div></> },
            { label: "Why", cell: (g) => <Lines>{g.why}</Lines> },
            { label: "Last audit, and findings open", width: "24%", cell: (g) => <>{g.last_on ? showDate(g.last_on) : "Never audited"}{g.open_findings ? <div className="small">{g.open_findings}</div> : null}</> },
            { label: "Next", width: "4.4rem", cell: (g) => g.year },
          ]}
        />
      </Section>

      <Section title="Part B: Three-Year Strategy">
        <Facts
          items={[
            [`From ${year} to ${year + 2}`, <Lines key="s">{plan.strategy || "Not written yet"}</Lines>],
            ...(plan.qppv ? [["What the QPPV said", <Lines key="q">{plan.qppv}</Lines>] as [string, ReactNode]] : []),
          ]}
        />
      </Section>

      <Section title={`Part C: The Audits of ${year}`}>
        <Table
          rows={audits}
          keyOf={(r) => r.id}
          empty="No audit is in the plan yet."
          dim={(r) => r.state === "withdrawn"}
          columns={[
            { label: "Number", width: "7.6rem", cell: (r) => r.number },
            { label: "Auditee", width: "22%", cell: (r) => <b>{r.audit.area}</b> },
            { label: "Scope, objectives and criteria", cell: (r) => <><Lines>{r.audit.objectives}</Lines><div className="small">Measured against: <Lines>{r.audit.criteria}</Lines></div></> },
            { label: "Month", width: "5.8rem", cell: (r) => monthName(r.audit.month) },
            { label: "Lead auditor", width: "18%", cell: (r) => <>{r.lead?.name ?? "Not named yet"}{r.state === "withdrawn" ? <div className="small">{STATES.withdrawn}</div> : null}</> },
          ]}
        />
        <div style={{ height: 14 }} />
        <Facts items={[["Room for follow-up and for-cause audits", <Lines key="r">{plan.room || "Not written yet"}</Lines>]]} />
      </Section>

      <Section title="Part D: Approval and Changes">
        <Facts
          items={[
            ["Written by", `${plan.writer}, ${showTime(plan.written_at)}`],
            ["Approved by", plan.approved_at ? `${plan.approver}, ${showTime(plan.approved_at)}` : "Not yet"],
            ["Signed by the Chief Executive Officer", plan.ceo_on ? `${plan.ceo}, on ${showDate(plan.ceo_on)}` : "Not yet"],
          ]}
        />
        <div style={{ height: 14 }} />
        <Table
          rows={changes}
          keyOf={(c) => c.id}
          empty="Nothing was changed since its approval."
          columns={[
            { label: "On", width: "20%", cell: (c) => showTime(c.at).replace(/ Cairo time$/, "") },
            { label: "Change", cell: (c) => <b>{c.what}</b> },
            { label: "Why", width: "32%", cell: (c) => c.reason },
            { label: "By", width: "18%", cell: (c) => c.by },
          ]}
        />
      </Section>
      <Sign of={["QA Specialist: name, signature and date", "QA Manager: name, signature and date", "Chief Executive Officer: name, signature and date"]} />
      <p className="small muted" style={{ marginTop: 18 }}>Every time is Cairo time. Paper period: the signed paper original is the official record.</p>
    </div>
  );
}
