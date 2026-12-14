import { listBackups, restoreTests } from "@/lib/backup";
import { getParam, PARAMETERS, departments, type ParamId } from "@/lib/settings";
import { dataDir } from "@/lib/store/db";
import { showDate, showTime } from "@/lib/time";
import { can } from "@/lib/users";
import { APP_VERSION, releases } from "@/lib/version";
import { countOf } from "@/lib/words";
import { db, requireAny } from "@/server/context";
import { ActionForm } from "@/ui/client";
import { PageHead, Section, Table, Tag } from "@/ui/ui";
import { backupAction, departmentAction, paramAction, restoreTestAction } from "./actions";

export const metadata = { title: "System" };

export default async function System() {
  const user = await requireAny("readCompliance", "manageSettings");
  const store = db();
  const ops = can(user, "runOperations");
  const quality = can(user, "manageSettings");
  const backups = ops ? listBackups(dataDir()).slice(0, 10) : [];
  const tests = restoreTests(store, 12);
  const params = (Object.keys(PARAMETERS) as ParamId[]).map((id) => ({ id, ...PARAMETERS[id], current: getParam(store, id) }));

  return (
    <>
      <PageHead
        eyebrow={`AEGIS ${APP_VERSION}`}
        title={
          <>
            The system, <em>on the record.</em>
          </>
        }
        lead="Its version and releases, the parameters the SOPs set, the department codes, and the backups with their weekly restore tests."
      />

      <Section title="Releases">
        <Table
          rows={releases(store)}
          keyOf={(r) => r.version}
          empty=""
          columns={[
            { label: "Version", width: "6rem", cell: (r) => <span className="id">{r.version}</span> },
            { label: "Released", width: "8rem", cell: (r) => showDate(r.released_on) },
            { label: "What it brought", cell: (r) => r.notes },
            { label: "Change control", width: "16rem", cell: (r) => <span className="small">{r.change_ref}</span> },
          ]}
        />
      </Section>

      <Section title="Parameters set by the SOPs">
        <Table
          rows={params}
          keyOf={(p) => p.id}
          empty=""
          columns={[
            { label: "Id", width: "4.5rem", cell: (p) => <span className="id">{p.id}</span> },
            { label: "Parameter", cell: (p) => p.label },
            { label: "Value", width: "10rem", cell: (p) => <b>{`${p.current} ${p.unit}`}</b> },
            ...(quality
              ? [
                  {
                    label: "Change",
                    width: "19rem",
                    cell: (p: (typeof params)[number]) => (
                      <details className="panel">
                        <summary className="small">Change</summary>
                        <ActionForm action={paramAction.bind(null, p.id)} className="f">
                          <input name="value" defaultValue={String(p.current)} aria-label="New value" required />
                          <input name="reason" placeholder="Reason, for example the new SOP issue" aria-label="Reason" required />
                          <button className="btn small" type="submit">Save</button>
                        </ActionForm>
                      </details>
                    ),
                  },
                ]
              : []),
          ]}
        />
      </Section>

      <Section title="Department codes · QAS001">
        <Table
          rows={departments(store)}
          keyOf={(d) => d.code}
          empty=""
          columns={[
            { label: "Code", width: "5rem", cell: (d) => <span className="id">{d.code}</span> },
            { label: "Department", cell: (d) => d.name },
          ]}
        />
        {quality ? (
          <details className="panel">
            <summary>Add a department</summary>
            <ActionForm action={departmentAction}>
              <div className="row">
                <label className="fld">
                  <span>Two-letter code</span>
                  <input name="code" maxLength={2} required />
                </label>
                <label className="fld">
                  <span>Name</span>
                  <input name="name" required />
                </label>
              </div>
              <label className="fld">
                <span>Reason</span>
                <input name="reason" required />
              </label>
              <button className="btn" type="submit">
                Add
              </button>
            </ActionForm>
          </details>
        ) : null}
      </Section>

      <Section title="Restore tests" count={tests.length}>
        <Table
          rows={tests}
          keyOf={(t) => t.id}
          empty="No restore test yet. The daily job runs one every week."
          columns={[
            { label: "When", width: "12rem", cell: (t) => <span className="small">{showTime(t.at)}</span> },
            { label: "Result", width: "7rem", cell: (t) => <Tag kind={t.passed ? "passed" : "failed"}>{t.passed ? "Passed" : "Failed"}</Tag> },
            { label: "Checks", cell: (t) => (<>{t.detail}<div className="small muted">Chain {t.chain_ok ? "intact" : "BROKEN"} · files {t.files_ok ? "match" : "DO NOT match"} · counts {t.counts_ok ? "match" : "DO NOT match"}</div></>) },
            { label: "Backup", width: "13rem", cell: (t) => <span className="small">{t.backup_name}</span> },
          ]}
        />
      </Section>

      {ops ? (
        <Section title="Backups" count={backups.length}>
          <div className="acts" style={{ marginBottom: 12 }}>
            <ActionForm action={backupAction} className="acts">
              <button className="btn ghost" type="submit">Back up now</button>
            </ActionForm>
            <ActionForm action={restoreTestAction} className="acts">
              <button className="btn ghost" type="submit">Run a restore test now</button>
            </ActionForm>
          </div>
          <Table
            rows={backups}
            keyOf={(b) => b.name}
            empty="No backup yet. The daily job writes one every night."
            columns={[
              { label: "Backup", width: "14rem", cell: (b) => <span className="small">{b.name}</span> },
              { label: "Written", width: "12rem", cell: (b) => <span className="small">{showTime(b.createdAt)}</span> },
              { label: "Holds", cell: (b) => `${countOf(Object.values(b.counts).reduce((a, c) => a + c, 0), "record")}, ${countOf(b.files.length, "file")}, audit chain to record ${b.chainHead?.seq ?? 0}` },
            ]}
          />
          <p className="small muted">Backups are written read-only. The off-platform weekly copy is set up at hosting (docs/operations.md).</p>
        </Section>
      ) : null}
    </>
  );
}
