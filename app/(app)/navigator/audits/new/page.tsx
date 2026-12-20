import Link from "next/link";
import { redirect } from "next/navigation";
import { planOf, plans, uncovered } from "@/lib/audit-plan";
import { listAudits, monthName, shortName, TYPES, type AuditType } from "@/lib/audit-record";
import { issueName, seenIssue } from "@/lib/issue-manager";
import { isQuality, nextNumber } from "@/lib/quality-record";
import { cairoDay } from "@/lib/time";
import { can } from "@/lib/users";
import { db, requireUser } from "@/server/context";
import { AUDITS } from "@/server/modules";
import { areaOptions, auditorOptions, countGrades, monthOptions, ScopeFields } from "@/ui/audit-parts";
import { Section } from "@/ui/bar";
import { ActionForm } from "@/ui/client";
import { Pick, Reason } from "@/ui/issue-forms";
import { Long, people, Send, Short } from "@/ui/quality-forms";
import { openAuditAction } from "../actions";

export const metadata = { title: "New audit" };

const ABOUT: Record<AuditType, string> = {
  planned: "One of the audits of the yearly plan. It is prepared in its month, and begins once the plan is approved.",
  for_cause: "Something went wrong, or is suspected, and cannot wait for the plan. The notice may be shorter than ten working days.",
  follow_up: "It looks again at the findings of an earlier audit: that what was promised was done, and that it works. A critical finding is closed only after one.",
  inspection: "The Egyptian Drug Authority, or another authority, inspects Sato. What was asked, handed over and still owed is kept here, then its findings are followed like any other.",
};

type Asked = { type?: string; area?: string; year?: string; follows?: string; issue?: string };

/** AU-03, AU-04, AU-12: Quality opens an audit or an inspection. Each kind asks only what it needs. */
export default async function NewAudit({ searchParams }: { searchParams: Promise<Asked> }) {
  const user = await requireUser();
  if (!isQuality(user)) redirect(AUDITS);
  const store = db();
  const asked = await searchParams;
  const type: AuditType = asked.type && Object.hasOwn(TYPES, asked.type) ? (asked.type as AuditType) : "planned";
  const inspection = type === "inspection";
  const no = Number(asked.issue);
  const issue = Number.isInteger(no) && no > 0 ? seenIssue(store, user, no) : null;
  const today = cairoDay();
  const year = Number(today.slice(0, 4));
  const inUse = plans(store).filter((p) => p.year >= year).reverse();
  // An approved plan takes an audit only from a Quality Approver, so the others start at the plan that is being written.
  const adds = can(user, "approveQuality");
  const plan = type === "planned" ? (planOf(store, Number(asked.year)) ?? inUse.find((p) => adds || !p.approved_at) ?? inUse[0] ?? null) : null;
  const firstMonth = plan?.year === year ? Number(today.slice(5, 7)) : 1;
  const due = plan ? uncovered(store, plan) : [];
  const before = type === "follow_up" ? listAudits(store, user, { view: "all" }).filter((r) => r.step("approved")) : [];
  const places = areaOptions(store);
  const leads = inspection ? [] : auditorOptions(store);
  const to = (t: string) => `${AUDITS}/new?${new URLSearchParams({ type: t, ...(issue ? { issue: String(issue.id) } : {}) })}`;

  const stop = !places.length ? <>Nothing is in the list of what is audited yet. <Link href={`${AUDITS}/auditors`}>Write that list first</Link></>
    : type === "planned" && !plan ? <>The plan of {year} is not started yet. <Link href={`${AUDITS}/plan`}>Start it first</Link></>
      : plan?.approved_at && !adds ? <>The plan of {plan.year} is approved, so only a Quality Approver adds an audit to it, with the reason.</>
        : type === "follow_up" && !before.length ? <>No audit has an approved report yet, so there is nothing to follow up.</>
          : null;

  return (
    <>
      <nav className="tabbar" aria-label="Which kind of audit">
        {Object.entries(TYPES).map(([t, label]) => (
          <Link key={t} href={to(t)} aria-current={t === type ? "page" : undefined}>
            {label}
          </Link>
        ))}
      </nav>
      <Section title={inspection ? "New Inspection" : `New ${TYPES[type].replace(/([ -])([a-z])/g, (_, gap: string, c: string) => gap + c.toUpperCase())}`}>
        <p>
          {ABOUT[type]} {issue ? `It starts from ${issueName(issue)}, and both records name each other. ` : ""}
          {stop ? null : <>Its number will be <span style={{ whiteSpace: "nowrap" }}>{nextNumber(store, "audit", plan ? `${plan.year}-01-01` : today)}</span>.</>}
        </p>
        {stop ? <p className="note">{stop}</p> : (
          <ActionForm key={`${type}${plan?.year ?? ""}`} action={openAuditAction.bind(null, type)}>
            {issue ? <input type="hidden" name="issue" value={issue.id} /> : null}
            {plan ? (
              <>
                {inUse.length > 1 ? <p>For the plan of <b>{plan.year}</b>. {inUse.filter((p) => p.year !== plan.year).map((p) => <Link key={p.year} href={`${AUDITS}/new?type=planned&year=${p.year}`}>Use the plan of {p.year}</Link>)}</p> : null}
                <input type="hidden" name="year" value={plan.year} />
              </>
            ) : null}
            {type === "follow_up" ? (
              <Pick name="follows" label="The audit whose findings it checks" value={before.some((r) => String(r.id) === asked.follows) ? Number(asked.follows) : null} options={before.map((r) => ({ value: r.id, label: `${r.number}, ${r.audit.area}: ${countGrades(r.standing).toLowerCase()}${r.standing.length ? ` (${r.standing.map(shortName).join(", ")})` : ""}` }))} required />
            ) : (
              <div className="row">
                <Pick name="area" label={inspection ? "What is inspected" : "What is audited"} value={places.some((x) => String(x.value) === asked.area) ? Number(asked.area) : null} options={places} hint={due.length ? `Due in ${plan?.year}, with no audit yet: ${due.map((g) => g.area).join(", ")}.` : undefined} required />
                {plan ? <Pick name="month" label={`Month of ${plan.year}`} value={null} options={monthOptions.filter((m) => Number(m.value) >= firstMonth)} hint={firstMonth > 1 ? `From ${monthName(firstMonth)}.` : undefined} required /> : null}
              </div>
            )}
            {type === "for_cause" ? <Long name="cause" label="What calls for it" hint="The deviation, the complaint or the suspicion, with its number when it has one." value={issue ? `${issueName(issue)}: ${issue.subject}` : ""} rows={2} max={2000} required /> : null}
            <ScopeFields store={store} inspection={inspection} />
            {inspection ? (
              <div className="row">
                <Pick name="owner" label="Who follows it to its end" value={null} empty="Me" options={people(store)} />
                <Short name="ownRef" label="The Authority's reference" hint="Of its letter, when there is one." />
              </div>
            ) : (
              <Pick
                name="lead"
                label="Lead auditor"
                value={null}
                empty={leads.length ? "Not chosen yet" : "No auditor is approved yet"}
                options={leads}
                hint={leads.length ? "From the approved auditors. Nobody audits their own work, or the work of their own manager." : <Link href={`${AUDITS}/auditors`}>Approve the first auditor</Link>}
              />
            )}
            {plan?.approved_at ? <Reason hint={`The plan of ${plan.year} is approved, so this audit stands in it as a change, with this reason.`} /> : null}
            <details className="panel">
              <summary>It already has a number in the paper log</summary>
              <Short name="number" label="Its number" hint={`Such as AUD-${plan?.year ?? year}-01. It is kept as it is. Left empty, AEGIS gives the next one.`} max={20} />
            </details>
            <Send>{inspection ? "Open the inspection" : plan && !plan.approved_at ? "Add it to the plan" : "Open the audit"}</Send>
          </ActionForm>
        )}
      </Section>
    </>
  );
}
