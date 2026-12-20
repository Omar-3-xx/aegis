import Link from "next/link";
import { CLEARS, COMPANY_RULES, FIELD_KINDS, FIELD_NEEDED, fieldsOf, issueTypes, ownLogOf, ownLogRefusal, paths, PRIORITIES, RAISED_BY, workers, type Field, type IssueType } from "@/lib/issue-setup";
import { can } from "@/lib/users";
import { countOf } from "@/lib/words";
import { db, requireCan } from "@/server/context";
import { Section } from "@/ui/bar";
import { ActionForm } from "@/ui/client";
import { Icon } from "@/ui/icons";
import { keep, Pick, Reason, Retire } from "@/ui/issue-forms";
import { RefreshButton } from "@/ui/refresh";
import { Facts, Table } from "@/ui/ui";
import { fieldAction, typeAction } from "../actions";

export const metadata = { title: "Issue types" };

const HERE = "/navigator/issues/types";
const choices = (of: Record<string, string>) => Object.entries(of).map(([value, label]) => ({ value, label }));

/** IM-02: the kinds of issue: what each asks, who handles it, by when, and who clears it. */
export default async function Types({ searchParams }: { searchParams: Promise<{ id?: string; add?: string }> }) {
  const user = await requireCan("readEveryIssue");
  const store = db();
  const edits = can(user, "manageIssues");
  const asked = await searchParams;
  const types = issueTypes(store, true);
  const type = types.find((t) => t.id === Number(asked.id));

  if (!type && asked.add === "1" && edits) return <Section title="New issue Type">{form()}</Section>;
  if (!type) {
    return (
      <Section
        title="Issue types"
        count={types.length}
        tools={
          <>
            {edits ? (
              <Link href={`${HERE}?add=1`} title="Add an issue type" aria-label="Add an issue type">
                <Icon name="plus" size={19} />
              </Link>
            ) : null}
            <RefreshButton />
          </>
        }
      >
        <Table
          rows={types}
          keyOf={(t) => t.id}
          empty={edits ? "No issue type is set up yet. Add one, or set them up in one step in Issue admin." : "No issue type is set up yet."}
          dim={(t) => !!t.retired}
          columns={[
            { label: "Issue type", width: "20%", cell: (t) => <><Link href={`${HERE}?id=${t.id}`}><b>{t.name}</b></Link>{t.retired ? <span className="small muted"> Out of use</span> : null}{ownLogOf(t.name) ? <div className="small muted">Has a log of its own: not raised here</div> : null}</> },
            { label: "When to use it", cell: (t) => t.about },
            { label: "Handled by", width: "17%", cell: (t) => t.handler_name },
            { label: "Target", width: "6rem", cell: (t) => countOf(t.target_days, "day") },
            { label: "Workflow", width: "17%", cell: (t) => t.path_title ?? "None" },
          ]}
        />
        <p className="small muted">
          An issue type is for a problem with no log of its own. Complaints, deviations, CAPAs, recalls, audits, non-conformances, changes and batch releases each have their log, and are never raised here.
          {edits ? "" : " Document Control and the Quality Approvers set up the issue types."}
        </p>
      </Section>
    );
  }

  const fields = fieldsOf(store, type.id, true);
  const own = ownLogOf(type.name);
  return (
    <>
      <Section title={type.name} tools={<RefreshButton />}>
        {own ? <p className="note">{ownLogRefusal(own)} Nobody raises an issue of this type{type.retired ? "" : ": take it out of use"}.</p> : null}
        {edits ? (
          <>
            {form(type)}
            {own && type.retired ? null : <Retire table="im_types" id={type.id} retired={!!type.retired} />}
          </>
        ) : (
          <Facts
            items={[
              ["When to use it", type.about],
              ["Handled by", type.handler_name],
              ["Target", countOf(type.target_days, "day")],
              ["Follow-up", countOf(type.follow_days, "day")],
              ["Priority", PRIORITIES[type.priority]],
              ["Workflow", type.path_title ? `${type.path_title}${type.auto_start ? ", started when the issue is raised" : ""}` : "None"],
              ["Company", COMPANY_RULES[type.company]],
              ["Raised by", RAISED_BY[type.raised_by]],
              ["Cleared by", CLEARS[type.clears]],
              ["Once closed", type.lock_cleared ? "Locked: nothing is added" : "The journal stays open"],
            ]}
          />
        )}
        <p>
          <Link href={HERE}>Every issue type</Link>
        </p>
      </Section>
      <Section title="What It Asks" count={fields.filter((f) => !f.retired).length}>
        <Table
          rows={fields}
          keyOf={(f) => f.id}
          empty="Only what every issue says: its subject, what happened, its priority, severity, category and product."
          dim={(f) => !!f.retired}
          columns={[
            { label: "Question", cell: (f) => <><b>{f.label}</b>{f.kind === "choice" ? <div className="small muted">{f.choices.split("\n").join(", ")}</div> : null}</> },
            { label: "Answer", width: "20%", cell: (f) => FIELD_KINDS[f.kind] },
            { label: "Required", width: "20%", cell: (f) => FIELD_NEEDED[f.needed] },
            ...(edits ? [{ label: "In use", width: "20%", cell: (f: Field) => <Retire table="im_fields" id={f.id} retired={!!f.retired} /> }] : []),
          ]}
        />
        {edits ? (
          <details className="panel" style={{ marginTop: 14 }}>
            <summary>Add a question</summary>
            <ActionForm action={fieldAction.bind(null, type.id)}>
              <label className="fld">
                <span>Question</span>
                <input name="label" minLength={2} maxLength={120} required />
              </label>
              <div className="row">
                <Pick name="kind" label="Answer" value="text" options={choices(FIELD_KINDS)} />
                <Pick name="needed" label="Required" value="no" options={choices(FIELD_NEEDED)} />
              </div>
              <label className="fld">
                <span>Choices</span>
                <textarea name="choices" maxLength={2000} rows={4} />
                <small>Only for a choice from a list. One on each line.</small>
              </label>
              <Reason />
              <div className="acts">
                <button className="btn" type="submit">
                  Add the question
                </button>
              </div>
            </ActionForm>
          </details>
        ) : null}
      </Section>
    </>
  );

  function form(t?: IssueType) {
    const people = workers(store).map((u) => ({ id: u.id, title: `${u.name}, ${u.job_title}` }));
    return (
      <ActionForm action={typeAction.bind(null, t?.id ?? null)}>
        <label className="fld">
          <span>Name</span>
          <input name="name" defaultValue={t?.name} minLength={2} maxLength={60} required />
        </label>
        <label className="fld">
          <span>When to use it</span>
          <input name="about" defaultValue={t?.about} maxLength={500} />
          <small>Shown to the person who raises the issue.</small>
        </label>
        <div className="row">
          <Pick name="handler" label="Handled by" value={t?.handler_id ?? null} options={keep(people, t?.handler_id, t?.handler_name)} required />
          <Pick name="priority" label="Priority" value={t?.priority ?? "medium"} options={choices(PRIORITIES)} />
        </div>
        <div className="row">
          <label className="fld">
            <span>Follow-up, in days</span>
            <input type="number" name="followDays" defaultValue={t?.follow_days ?? 10} min={1} max={730} required />
          </label>
          <label className="fld">
            <span>Target, in days</span>
            <input type="number" name="targetDays" defaultValue={t?.target_days ?? 30} min={1} max={730} required />
          </label>
        </div>
        <div className="row">
          <Pick name="path" label="Workflow" value={t?.path_id ?? null} empty="None" options={paths(store).map((p) => ({ value: p.id, label: p.title }))} />
          <Pick name="company" label="Company" value={t?.company ?? "no"} options={choices(COMPANY_RULES)} />
        </div>
        <div className="row">
          <Pick name="raisedBy" label="Raised by" value={t?.raised_by ?? "everyone"} options={choices(RAISED_BY)} />
          <Pick name="clears" label="Cleared by" value={t?.clears ?? "approver"} options={choices(CLEARS)} />
        </div>
        <div className="checks">
          <label className="check">
            <input type="checkbox" name="autoStart" defaultChecked={!!t?.auto_start} />
            <span>Start the workflow when the issue is raised</span>
          </label>
          <label className="check">
            <input type="checkbox" name="lockCleared" defaultChecked={t ? !!t.lock_cleared : true} />
            <span>Lock the issue once it is closed</span>
          </label>
        </div>
        <Reason />
        <div className="acts">
          <button className="btn" type="submit">
            {t ? "Save the issue type" : "Add the issue type"}
          </button>
          {t ? null : <Link href={HERE}>Every issue type</Link>}
        </div>
      </ActionForm>
    );
  }
}
