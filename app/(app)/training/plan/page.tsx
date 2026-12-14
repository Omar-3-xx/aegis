import Link from "next/link";
import { cairoDay, showTime } from "@/lib/time";
import { listPlans, planItems, planScopes, scopeName } from "@/lib/training-plan";
import { can } from "@/lib/users";
import { db, requireAny } from "@/server/context";
import { ActionForm } from "@/ui/client";
import { PageHead, Section, Table, Tag } from "@/ui/ui";
import { createPlanAction } from "./actions";

export const metadata = { title: "Annual training plan" };

const STATUS: Record<string, string> = { draft: "Draft", approved: "Approved", closed: "Closed" };

export default async function Plans() {
  const user = await requireAny("manageTraining", "seeOverdue");
  const store = db();
  const year = Number(cairoDay().slice(0, 4));
  const plans = listPlans(store).map((p) => {
    const items = planItems(store, p.id);
    const live = items.filter((i) => !i.cancelled);
    return { ...p, items: live.length, held: live.filter((i) => i.held_on).length };
  });

  return (
    <>
      <PageHead
        eyebrow="Training · QAS002-F08"
        title={
          <>
            The annual training <em>plan</em>
          </>
        }
        lead="The year's general training: GMP and GVP, data integrity, documentation, safety and soft skills. Training on the company's own SOPs comes from the training matrix instead. Once a Quality Approver signs a plan, each item is assigned to the people it covers."
      >
        <p className="acts" style={{ marginTop: 14 }}>
          <Link className="btn ghost" href="/training/compliance">
            Training compliance
          </Link>
          <Link className="btn ghost" href="/training">
            Back to training
          </Link>
        </p>
      </PageHead>

      <Section title="Plans" count={plans.length}>
        <Table
          rows={plans}
          keyOf={(p) => p.id}
          empty="No plan yet."
          columns={[
            { label: "Year", width: "6rem", cell: (p) => <Link className="id" href={`/training/plan/${p.id}`}>{p.year}</Link> },
            { label: "Scope", cell: (p) => <Link href={`/training/plan/${p.id}`}>{scopeName(p.scope)}</Link> },
            { label: "Status", width: "9rem", cell: (p) => <Tag kind={p.status === "closed" ? "obsolete" : p.status === "approved" ? "effective" : "draft"}>{STATUS[p.status]}</Tag> },
            { label: "Revision", width: "7rem", cell: (p) => p.revision },
            { label: "Items held", width: "8rem", cell: (p) => `${p.held} of ${p.items}` },
            { label: "Approved", width: "13rem", cell: (p) => <span className="small">{p.approved_at ? showTime(p.approved_at) : <span className="muted">Not yet</span>}</span> },
          ]}
        />
      </Section>

      {can(user, "manageTraining") ? (
        <Section title="Start a plan">
          <ActionForm action={createPlanAction}>
            <div className="row">
              <label className="fld">
                <span>Year</span>
                <select name="year" defaultValue={year}>
                  {[year - 1, year, year + 1].map((y) => (
                    <option key={y}>{y}</option>
                  ))}
                </select>
              </label>
              <label className="fld">
                <span>Scope</span>
                <select name="scope" defaultValue="">
                  <option value="">Company-wide</option>
                  {planScopes(store).map((d) => (
                    <option key={d} value={d}>
                      {d} department
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <p className="small muted">The plan starts as a draft with items 01 to 04, the routine yearly training QAS002 names.</p>
            <button className="btn" type="submit">
              Start the plan
            </button>
          </ActionForm>
        </Section>
      ) : null}
    </>
  );
}
