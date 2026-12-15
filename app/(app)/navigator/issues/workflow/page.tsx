import Link from "next/link";
import { actionTypes, OWNER_KINDS, paths, stepsOf, workers, type ActionType, type Path, type PathStep } from "@/lib/issue-setup";
import { can } from "@/lib/users";
import { countOf } from "@/lib/words";
import { db, requireCan } from "@/server/context";
import { Section } from "@/ui/bar";
import { ActionForm } from "@/ui/client";
import { Pick, Reason, Retire } from "@/ui/issue-forms";
import { RefreshButton } from "@/ui/refresh";
import { Table } from "@/ui/ui";
import { actionTypeAction, pathAction, removeStepAction, stepAction } from "../actions";

export const metadata = { title: "Workflow" };

const HERE = "/navigator/issues/workflow";

/** IM-02: the workflows an issue follows, and the types of action they are made of. */
export default async function Workflows({ searchParams }: { searchParams: Promise<{ id?: string; action?: string }> }) {
  const user = await requireCan("readEveryIssue");
  const store = db();
  const edits = can(user, "manageIssues");
  const asked = await searchParams;
  const roads = paths(store, true);
  const kinds = actionTypes(store, true);
  const road = roads.find((p) => p.id === Number(asked.id));
  const kind = edits ? kinds.find((a) => a.id === Number(asked.action)) : undefined;

  if (kind) return <Section title={`Change ${kind.title}`}>{actionForm(kind)}</Section>;
  if (road) return <One p={road} />;
  return (
    <>
      <Section title="Workflows" count={roads.filter((p) => !p.retired).length} tools={<RefreshButton />}>
        <Table
          rows={roads}
          keyOf={(p) => p.id}
          empty="No workflow is set up yet."
          dim={(p) => !!p.retired}
          columns={[
            { label: "Workflow", width: "30%", cell: (p) => <><Link href={`${HERE}?id=${p.id}`}><b>{p.title}</b></Link>{p.retired ? <span className="small muted"> Out of use</span> : null}<div className="small muted">{p.code}</div></> },
            { label: "Its steps", cell: (p) => stepsOf(store, p.id).map((s) => s.title).join(", ") || "None yet" },
            ...(edits ? [{ label: "In use", width: "20%", cell: (p: Path) => <Retire table="im_paths" id={p.id} retired={!!p.retired} /> }] : []),
          ]}
        />
        {edits ? (
          <details className="panel" style={{ marginTop: 14 }}>
            <summary>Add a workflow</summary>
            <ActionForm action={pathAction}>
              <div className="row">
                <Code />
                <label className="fld">
                  <span>Title</span>
                  <input name="title" minLength={2} maxLength={100} required />
                </label>
              </div>
              <label className="fld">
                <span>When to use it</span>
                <input name="description" maxLength={1000} />
              </label>
              <Reason />
              <div className="acts">
                <button className="btn" type="submit">
                  Add the workflow
                </button>
              </div>
            </ActionForm>
          </details>
        ) : null}
      </Section>
      <Section title="Action Types" count={kinds.filter((a) => !a.retired).length}>
        <Table
          rows={kinds}
          keyOf={(a) => a.id}
          empty="No action type is set up yet."
          dim={(a) => !!a.retired}
          columns={[
            { label: "Action", width: "28%", cell: (a) => <><b>{edits ? <Link href={`${HERE}?action=${a.id}`}>{a.title}</Link> : a.title}</b>{a.retired ? <span className="small muted"> Out of use</span> : null}<div className="small muted">{a.code}</div></> },
            { label: "What the person does", cell: (a) => <>{a.instructions}<div className="small muted">{[a.may_redirect ? "Can be given to someone else" : "", a.may_return ? "Can send the issue back" : ""].filter(Boolean).join(". ")}</div></> },
            { label: "Time", width: "7rem", cell: (a) => countOf(a.days, "working day") },
            ...(edits ? [{ label: "In use", width: "18%", cell: (a: ActionType) => <Retire table="im_action_types" id={a.id} retired={!!a.retired} /> }] : []),
          ]}
        />
        {edits ? (
          <details className="panel" style={{ marginTop: 14 }}>
            <summary>Add an action type</summary>
            {actionForm()}
          </details>
        ) : null}
      </Section>
    </>
  );

  function Code({ value }: { value?: string }) {
    return (
      <label className="fld">
        <span>Code</span>
        <input name="code" defaultValue={value} minLength={2} maxLength={12} required />
        <small>2 to 12 letters, digits or dashes, for example CAUSE.</small>
      </label>
    );
  }

  function actionForm(a?: ActionType) {
    return (
      <ActionForm action={actionTypeAction.bind(null, a?.id ?? null)}>
        <div className="row">
          <Code value={a?.code} />
          <label className="fld">
            <span>Title</span>
            <input name="title" defaultValue={a?.title} minLength={2} maxLength={100} required />
          </label>
          <label className="fld">
            <span>Working days</span>
            <input type="number" name="days" defaultValue={a?.days ?? 5} min={1} max={365} required />
          </label>
        </div>
        <label className="fld">
          <span>What the person does</span>
          <textarea name="instructions" defaultValue={a?.instructions} minLength={5} maxLength={2000} rows={4} required />
        </label>
        <div className="checks">
          <label className="check">
            <input type="checkbox" name="mayRedirect" defaultChecked={a ? !!a.may_redirect : true} />
            <span>The person can give it to someone else</span>
          </label>
          <label className="check">
            <input type="checkbox" name="mayReturn" defaultChecked={!!a?.may_return} />
            <span>The person can send the issue back</span>
          </label>
        </div>
        <Reason hint={a ? "Actions already given keep the words they were given with." : undefined} />
        <div className="acts">
          <button className="btn" type="submit">
            {a ? "Save the action type" : "Add the action type"}
          </button>
          {a ? <Link href={HERE}>Leave it as it is</Link> : null}
        </div>
      </ActionForm>
    );
  }

  function One({ p }: { p: Path }) {
    const steps = stepsOf(store, p.id);
    return (
      <>
        <Section title={p.title} count={countOf(steps.length, "step")} tools={<RefreshButton />}>
          {p.description ? <p>{p.description}</p> : null}
          <Table
            rows={steps}
            keyOf={(s) => s.id}
            empty="This workflow has no steps yet."
            columns={[
              { label: "Step", width: "4rem", cell: (s) => s.seq },
              { label: "Action", cell: (s) => <b>{s.title}</b> },
              { label: "Given to", width: "28%", cell: (s) => (s.owner_kind === "person" ? s.owner_name : OWNER_KINDS[s.owner_kind]) },
              { label: "Time", width: "8rem", cell: (s) => countOf(s.days, "working day") },
              ...(edits
                ? [
                    {
                      label: "Change",
                      width: "20%",
                      cell: (s: PathStep) => (
                        <details className="panel">
                          <summary>Take out</summary>
                          <ActionForm action={removeStepAction.bind(null, s.id)}>
                            <Reason />
                            <button className="btn warn small" type="submit">
                              Take this step out
                            </button>
                          </ActionForm>
                        </details>
                      ),
                    },
                  ]
                : []),
            ]}
          />
          <p className="small muted">Steps with the same number are given together. A change here does not touch the issues already on this workflow.</p>
          <p>
            <Link href={HERE}>Every workflow</Link>
          </p>
        </Section>
        {edits && !p.retired ? (
          <Section title="Add a Step">
            <ActionForm action={stepAction.bind(null, p.id)}>
              <div className="row">
                <label className="fld">
                  <span>Step</span>
                  <input type="number" name="seq" defaultValue={Math.max(0, ...steps.map((s) => s.seq)) + 1} min={1} max={99} required />
                </label>
                <Pick name="actionType" label="Action" value={null} options={actionTypes(store).map((a) => ({ value: a.id, label: a.title }))} required />
              </div>
              <Pick
                name="owner"
                label="Given to"
                value="handler"
                options={[
                  ...(["handler", "raiser", "manager"] as const).map((k) => ({ value: k, label: OWNER_KINDS[k] })),
                  ...workers(store).map((u) => ({ value: `person:${u.id}`, label: `${u.name}, ${u.job_title}` })),
                ]}
              />
              <Reason />
              <div className="acts">
                <button className="btn" type="submit">
                  Add the step
                </button>
              </div>
            </ActionForm>
          </Section>
        ) : null}
      </>
    );
  }
}
