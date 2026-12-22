import Link from "next/link";
import { restoreTests } from "@/lib/backup";
import { holidaysOf } from "@/lib/holidays";
import { lastNight } from "@/lib/night-record";
import { getParam, PARAMETERS, departments, type ParamId } from "@/lib/settings";
import { addDays, cairoDay, showDate, showTime } from "@/lib/time";
import { can } from "@/lib/users";
import { APP_VERSION, releases } from "@/lib/version";
import { db, requireAny } from "@/server/context";
import { ActionForm } from "@/ui/client";
import { PageHead, Section, Table, Tag } from "@/ui/ui";
import { departmentAction, holidayAction, paramAction, removeHolidayAction } from "./actions";

export const metadata = { title: "System" };

export default async function System() {
  const user = await requireAny("readCompliance", "manageSettings");
  const store = db();
  const ops = can(user, "runOperations");
  const quality = can(user, "manageSettings");
  const tests = restoreTests(store, 12);
  const night = lastNight(store);
  const today = cairoDay();
  const year = Number(today.slice(0, 4));
  const holidays = [year, year + 1].flatMap((y) => holidaysOf(store, y));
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
        lead="Its version and releases, the parameters the SOPs set, the official holidays, the department codes, the nightly run and the weekly restore tests of the backups."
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

      <Section title="Official holidays" id="holidays" count={holidays.filter((h) => !h.removed_on).length}>
        <p className="small">
          A deadline in working days skips the holidays on this list. A holiday counts for the deadlines given after the day it is written, so writing one or taking one off never moves a deadline already given. A deadline at the Authority never skips one.
        </p>
        <Table
          rows={holidays}
          keyOf={(h) => h.id}
          empty="No official holiday is written yet, so a public holiday counts as a working day."
          dim={(h) => !!h.removed_on || h.day < today}
          columns={[
            { label: "Day", width: "8rem", cell: (h) => <b>{showDate(h.day)}</b> },
            { label: "Holiday", cell: (h) => (<>{h.name}{h.removed_on ? <div className="small muted">Taken off on {showDate(h.removed_on)} by {h.removed_by_name}: {h.reason}</div> : null}</>) },
            { label: "Written", width: "14rem", cell: (h) => <span className="small">{showDate(h.added_on)}, {h.added_by_name}</span> },
            ...(ops
              ? [
                  {
                    label: "Change",
                    width: "17rem",
                    cell: (h: (typeof holidays)[number]) =>
                      h.removed_on || h.day <= today ? null : (
                        <details className="panel">
                          <summary className="small">Take off</summary>
                          <ActionForm action={removeHolidayAction.bind(null, h.id)} className="f">
                            <input name="reason" placeholder="Reason, for example moved by the Cabinet" aria-label="Reason" required />
                            <button className="btn small" type="submit">Take off</button>
                          </ActionForm>
                        </details>
                      ),
                  },
                ]
              : []),
          ]}
        />
        {ops ? (
          <details className="panel" open={!holidays.some((h) => !h.removed_on && h.day > today)}>
            <summary>Write a holiday</summary>
            <ActionForm action={holidayAction}>
              <div className="row">
                <label className="fld">
                  <span>First day</span>
                  <input type="date" name="from" min={addDays(today, 1)} required />
                </label>
                <label className="fld">
                  <span>Last day</span>
                  <input type="date" name="to" min={addDays(today, 1)} />
                  <small>Left empty, it is one day.</small>
                </label>
                <label className="fld">
                  <span>Name</span>
                  <input name="name" placeholder="For example Coptic Christmas" required />
                </label>
              </div>
              <button className="btn" type="submit">
                Write it
              </button>
            </ActionForm>
          </details>
        ) : null}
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

      <Section title="The nightly run">
        <p className={night && !night.ok ? "bad" : undefined}>{night ? night.summary : "No nightly run has finished on this release yet."}</p>
      </Section>

      <Section title="Restore tests" count={tests.length}>
        {ops ? (
          <p className="small">
            The backups, Back up now and Run a restore test now are on the <Link href="/backup">Backup</Link> page.
          </p>
        ) : null}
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

    </>
  );
}
