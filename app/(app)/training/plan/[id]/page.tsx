import Link from "next/link";
import { FillFromFile } from "@/ui/fill-from-file";
import { notFound } from "next/navigation";
import { cairoDay, showDate, showTime } from "@/lib/time";
import { getPlan, itemAttendance, itemDue, METHODS, planItems, planLabel, scopeName, type PlanItem } from "@/lib/training-plan";
import { jobTitles } from "@/lib/training";
import { can, getUser, listUsers } from "@/lib/users";
import { db, requireAny } from "@/server/context";
import { ActionForm, PrintButton } from "@/ui/client";
import { Facts, PageHead, PrintHead, Section, Table, Tag } from "@/ui/ui";
import { recordListPrint } from "../../../documents/actions";
import { addItemAction, approvePlanAction, cancelItemAction, closePlanAction, heldAction, updateItemAction } from "../actions";

export const metadata = { title: "Annual training plan" };

const pad2 = (n: number) => String(n).padStart(2, "0");
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

function monthName(month: string | null): string {
  return month ? `${MONTHS[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}` : "";
}

/** The fields of an item, shared by the add and the change forms. */
function ItemFields({ year, item, titles, locked }: { year: number; item?: PlanItem; titles: string[]; locked: boolean }) {
  return (
    <>
      <div className="row">
        <label className="fld">
          <span>Training topic</span>
          <input name="topic" defaultValue={item?.topic} required readOnly={locked} />
        </label>
        <label className="fld">
          <span>Target group or job title</span>
          {locked ? (
            <input name="target" defaultValue={item?.target} readOnly />
          ) : (
            <select name="target" defaultValue={item?.target ?? ""}>
              <option value="">Everyone in the plan's scope</option>
              {titles.map((t) => (
                <option key={t}>{t}</option>
              ))}
            </select>
          )}
        </label>
      </div>
      <div className="row">
        <label className="fld">
          <span>Trainer, or the external provider</span>
          <input name="trainer" defaultValue={item?.trainer} />
        </label>
        <label className="fld">
          <span>Method</span>
          <select name="method" defaultValue={item?.method ?? ""}>
            <option value="">Not chosen</option>
            {Object.entries(METHODS).map(([n, m]) => (
              <option key={n} value={n}>
                {n} · {m}
              </option>
            ))}
          </select>
        </label>
        <label className="fld">
          <span>Planned month</span>
          <input type="month" name="plannedMonth" min={`${year}-01`} max={`${year}-12`} defaultValue={item?.planned_month ?? ""} />
        </label>
        <label className="fld">
          <span>Exact date, once fixed</span>
          <input type="date" name="plannedOn" min={`${year}-01-01`} max={`${year}-12-31`} defaultValue={item?.planned_on ?? ""} />
        </label>
      </div>
    </>
  );
}

export default async function PlanPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireAny("manageTraining", "seeOverdue");
  const store = db();
  const plan = getPlan(store, Number((await params).id));
  if (!plan) notFound();
  const items = planItems(store, plan.id);
  const today = cairoDay();
  const edit = can(user, "manageTraining") && plan.status !== "closed";
  const approver = can(user, "approveQuality");
  const titles = jobTitles(store);
  const active = listUsers(store).filter((u) => u.status === "active");
  const nameOf = (id: number | null) => (id ? (getUser(store, id)?.name ?? "") : "");
  const why = plan.status === "approved";
  const reasonField = why ? (
    <label className="fld">
      <span>Reason for the change (the plan is approved: this raises its revision)</span>
      <input name="reason" required />
    </label>
  ) : null;
  const print = recordListPrint.bind(null, planLabel(plan));

  return (
    <>
      <PrintHead title={planLabel(plan)} by={user.name} />
      <PageHead
        eyebrow="Annual training plan · QAS002-F08"
        title={
          <>
            {plan.year}, <em>{scopeName(plan.scope).toLowerCase()}</em>
          </>
        }
        lead="Each item names its topic, who it is for, the trainer, the method and the month. When a session is held, tick who attended: their training is complete, and anyone absent stays open until they make it up."
      >
        <p className="acts noprint" style={{ marginTop: 14 }}>
          <PrintButton record={print} label="Print the plan" />
          <Link className="btn ghost" href="/training/plan">
            All plans
          </Link>
          <Link className="btn ghost" href="/training/compliance">
            Training compliance
          </Link>
        </p>
      </PageHead>

      <Facts
        items={[
          ["Status", <Tag key="s" kind={plan.status === "closed" ? "obsolete" : plan.status === "approved" ? "effective" : "draft"}>{plan.status === "closed" ? "Closed" : plan.status === "approved" ? "Approved" : "Draft"}</Tag>],
          ["Plan version", plan.revision ? `Revised on ${showDate(plan.revised_on)}, revision ${plan.revision}` : "Original"],
          ["Prepared by", `${nameOf(plan.prepared_by)}, ${showTime(plan.prepared_at)}`],
          ["Approved by", plan.approved_by ? <span key="a">{nameOf(plan.approved_by)}, {showTime(plan.approved_at)}<div className="small muted">{plan.approval_statement}</div></span> : ""],
          ["Closed by", plan.closed_by ? <span key="c">{nameOf(plan.closed_by)}, {showTime(plan.closed_at)}<div className="small muted">{plan.closing_note}</div></span> : ""],
        ]}
      />

      <Section title="Training items" count={items.filter((i) => !i.cancelled).length}>
        <Table
          rows={items}
          keyOf={(i) => i.id}
          empty="No items."
          dim={(i) => !!i.cancelled}
          columns={[
            { label: "No.", width: "4rem", cell: (i) => <span className="id">{pad2(i.no)}</span> },
            {
              label: "Training topic",
              cell: (i) => (
                <>
                  <b>{i.topic}</b>
                  <div className="small muted">{i.target || "Everyone in scope"}</div>
                  {i.cancelled ? <div className="small">Cancelled: {i.cancel_reason}</div> : null}
                </>
              ),
            },
            { label: "Trainer · method", width: "22%", cell: (i) => (<>{i.trainer || <span className="muted">No trainer yet</span>}<div className="small muted">{i.method ? METHODS[i.method] : ""}</div></>) },
            { label: "Planned", width: "10rem", cell: (i) => (i.planned_on ? showDate(i.planned_on) : monthName(i.planned_month) || <span className="muted">Not set</span>) },
            {
              label: "Done on",
              width: "12rem",
              cell: (i) => {
                if (i.cancelled) return <Tag kind="cancelled">Cancelled</Tag>;
                const people = itemAttendance(store, i.id).filter((a) => a.status !== "superseded");
                const done = people.filter((a) => a.status === "done").length;
                const due = itemDue(i);
                return (
                  <>
                    {i.held_on ? showDate(i.held_on) : due && plan.status === "approved" && due < today ? <Tag kind="overdue">Not held</Tag> : <span className="muted">Not yet</span>}
                    {people.length ? <div className="small muted">{done} of {people.length} trained</div> : null}
                  </>
                );
              },
            },
          ]}
        />
      </Section>

      {edit
        ? items
            .filter((i) => !i.cancelled && !i.held_on)
            .map((i) => {
              const assigned = itemAttendance(store, i.id).filter((a) => a.status !== "superseded");
              const others = active.filter((u) => !assigned.some((a) => a.user_id === u.id));
              return (
                <Section key={i.id} title={`Item ${pad2(i.no)} · ${i.topic}`} id={`item${i.no}`}>
                  {plan.status === "approved" ? (
                    <details className="noprint" open={!!itemDue(i) && itemDue(i)! <= today}>
                      <summary>Record the session</summary>
                      <ActionForm action={heldAction.bind(null, i.id)}>
                        <label className="fld">
                          <span>Held on</span>
                          <input type="date" name="heldOn" max={today} required />
                        </label>
                        <p className="small" style={{ margin: "8px 0 4px" }}>
                          <b>Who attended</b> ({assigned.length} assigned). Anyone not ticked stays open and turns overdue after {showDate(itemDue(i))}.
                        </p>
                        {assigned.map((a) => (
                          <label key={a.user_id} className="check">
                            <input type="checkbox" name="attendee" value={a.user_id} />
                            <span>
                              {a.name} <span className="muted">· {a.job_title}</span>
                            </span>
                          </label>
                        ))}
                        {others.length ? (
                          <details>
                            <summary className="small">Someone else attended</summary>
                            {others.map((u) => (
                              <label key={u.id} className="check">
                                <input type="checkbox" name="attendee" value={u.id} />
                                <span>
                                  {u.name} <span className="muted">· {u.job_title}</span>
                                </span>
                              </label>
                            ))}
                          </details>
                        ) : null}
                        <div className="row">
                          <label className="fld">
                            <span>Attendance sheet, QAS002-F03 (PDF or picture, optional)</span>
                            <input type="file" name="scan" accept="application/pdf,image/png,image/jpeg" />
                          </label>
                          <label className="fld">
                            <span>Note (optional)</span>
                            <input name="note" />
                          </label>
                        </div>
                        <FillFromFile input="scan" groups={{ attendee: "Who attended (the names on the sheet)" }} />
                        <button className="btn" type="submit">
                          Record the session
                        </button>
                      </ActionForm>
                    </details>
                  ) : null}
                  <details className="noprint">
                    <summary>Change this item</summary>
                    <ActionForm action={updateItemAction.bind(null, i.id)}>
                      <ItemFields year={plan.year} item={i} titles={titles} locked={why} />
                      {reasonField}
                      <button className="btn ghost" type="submit">
                        Save the item
                      </button>
                    </ActionForm>
                    <ActionForm action={cancelItemAction.bind(null, i.id)} className="acts" confirm={`Cancel item ${pad2(i.no)}? It stays on the plan, marked cancelled.`}>
                      <input name="reason" placeholder="Why it will not be held" required aria-label="Reason" style={{ flex: "1 1 12rem", width: "auto" }} />
                      <button className="btn ghost small" type="submit">
                        Cancel the item
                      </button>
                    </ActionForm>
                  </details>
                </Section>
              );
            })
        : null}

      {edit ? (
        <Section title="Add an item">
          <ActionForm action={addItemAction.bind(null, plan.id)}>
            <ItemFields year={plan.year} titles={titles} locked={false} />
            {reasonField}
            <button className="btn" type="submit">
              Add the item
            </button>
          </ActionForm>
        </Section>
      ) : null}

      {approver && plan.status === "draft" ? (
        <Section title="Approve the plan">
          {plan.prepared_by === user.id ? (
            <p className="note">You prepared this plan, so another Quality Approver signs it.</p>
          ) : (
            <ActionForm action={approvePlanAction.bind(null, plan.id)}>
              <p className="small">
                Signing records: <b>&ldquo;I approve the {planLabel(plan)}, revision {plan.revision}.&rdquo;</b> Each item is then assigned to the people it covers, due at the end of its month.
              </p>
              <label className="fld">
                <span>Your password, to sign</span>
                <input type="password" name="password" autoComplete="current-password" required />
              </label>
              <button className="btn" type="submit">
                Sign and approve
              </button>
            </ActionForm>
          )}
        </Section>
      ) : null}

      {approver && plan.status === "approved" ? (
        <Section title="Close the year">
          <ActionForm action={closePlanAction.bind(null, plan.id)} confirm="Close the plan? It cannot be changed afterwards.">
            <p className="small">Verifies the plan's execution. The plan and its items are then fixed; anyone still to train stays on the overdue list.</p>
            <label className="fld">
              <span>How the plan was carried out</span>
              <input name="note" required />
            </label>
            <label className="fld">
              <span>Your password, to sign</span>
              <input type="password" name="password" autoComplete="current-password" required />
            </label>
            <button className="btn" type="submit">
              Sign and close
            </button>
          </ActionForm>
        </Section>
      ) : null}
    </>
  );
}
