import Link from "next/link";
import { redirect } from "next/navigation";
import { cairoDay, showDate } from "@/lib/time";
import { isManagerOfAnyone } from "@/lib/training";
import { complianceYears, trainingCompliance, type Tally } from "@/lib/training-compliance";
import { can } from "@/lib/users";
import { db, requireUser } from "@/server/context";
import { PrintButton } from "@/ui/client";
import { PageHead, PrintHead, Section, Table, Tag } from "@/ui/ui";
import { recordListPrint } from "../../documents/actions";

export const metadata = { title: "Training compliance" };

function Pct({ value }: { value: number | null }) {
  return value === null ? <span className="muted">Nothing due</span> : <b>{value}%</b>;
}

/** The columns every breakdown shares: due, done, open, compliance and on time. */
function tallyColumns<T extends Tally>() {
  return [
    { label: "Due", width: "5.5rem", cell: (r: T) => r.due },
    { label: "Done", width: "5.5rem", cell: (r: T) => r.done },
    { label: "Open", width: "5.5rem", cell: (r: T) => (r.open ? <Tag kind="overdue">{r.open}</Tag> : 0) },
    { label: "Compliance", width: "8rem", cell: (r: T) => <Pct value={r.pct} /> },
    { label: "On time", width: "7rem", cell: (r: T) => <Pct value={r.onTimePct} /> },
  ];
}

export default async function Compliance({ searchParams }: { searchParams: Promise<{ year?: string }> }) {
  const user = await requireUser();
  const store = db();
  const quality = can(user, "manageTraining") || can(user, "seeOverdue");
  const manager = !quality && isManagerOfAnyone(store, user);
  if (!quality && !manager) redirect("/training");
  const today = cairoDay();
  const years = complianceYears(store, today);
  const asked = Number((await searchParams).year);
  const year = years.includes(asked) ? asked : Number(today.slice(0, 4));
  const c = trainingCompliance(store, { year, today, managerHrId: manager ? user.hr_id : undefined });
  const print = recordListPrint.bind(null, `training compliance ${year}`);

  return (
    <>
      <PrintHead title={`Training compliance ${year}${manager ? ` · team of ${user.name}` : ""}`} by={user.name} />
      <PageHead
        eyebrow="Training · QAS002"
        title={
          <>
            Training <em>compliance</em>, {year}
          </>
        }
        lead={`Of the training due by ${showDate(today)}, the share that is done, and the share done by its due date. It counts documents to read and sign, induction, the refresher and the annual plan's sessions, for the people active today${manager ? " in your team" : ""}. Training not yet due does not count against anyone.`}
      >
        <div className="acts noprint" style={{ marginTop: 14 }}>
          <form method="get" className="acts">
            <label className="fld" style={{ margin: 0 }}>
              <span>Year</span>
              <select name="year" defaultValue={year}>
                {years.map((y) => (
                  <option key={y}>{y}</option>
                ))}
              </select>
            </label>
            <button className="btn ghost small" type="submit">
              Show
            </button>
          </form>
          <PrintButton record={print} label="Print" />
          {quality ? (
            <Link className="btn ghost" href="/training/plan">
              Annual training plan
            </Link>
          ) : null}
          <Link className="btn ghost" href="/training">
            Back to training
          </Link>
        </div>
      </PageHead>

      <div className="figs">
        <div className="fig">
          <b className="ink">{c.overall.pct === null ? "None due" : `${c.overall.pct}%`}</b>
          <span className="micro">Compliance</span>
        </div>
        <div className="fig">
          <b className="ink">{c.overall.onTimePct === null ? "None due" : `${c.overall.onTimePct}%`}</b>
          <span className="micro">Done on time</span>
        </div>
        <div className="fig">
          <b className="ink">
            {c.overall.done} of {c.overall.due}
          </b>
          <span className="micro">Items done</span>
        </div>
        <div className="fig">
          <b className={c.overall.open ? undefined : "ink"}>{c.overall.open}</b>
          <span className="micro">Overdue, still open</span>
        </div>
      </div>
      <p className="small muted">
        {c.people} {c.people === 1 ? "person has" : "people have"} training due in {year}. The lowest compliance is listed first.
      </p>

      <Section title="By kind of training" count={c.byKind.length}>
        <Table rows={c.byKind} keyOf={(r) => r.label} empty="Nothing due yet." columns={[{ label: "Kind", cell: (r) => r.label }, ...tallyColumns<(typeof c.byKind)[number]>()]} />
      </Section>

      {!manager ? (
        <Section title="By department" count={c.byDepartment.length}>
          <Table
            rows={c.byDepartment}
            keyOf={(r) => r.label}
            empty="Nothing due yet."
            columns={[{ label: "Department", cell: (r) => (<>{r.label}<div className="small muted">{r.people} {r.people === 1 ? "person" : "people"}</div></>) }, ...tallyColumns<(typeof c.byDepartment)[number]>()]}
          />
        </Section>
      ) : null}

      {!manager ? (
        <Section title="By job title" count={c.byJobTitle.length}>
          <Table
            rows={c.byJobTitle}
            keyOf={(r) => r.label}
            empty="Nothing due yet."
            columns={[{ label: "Job title", cell: (r) => (<>{r.label}<div className="small muted">{r.people} {r.people === 1 ? "person" : "people"}</div></>) }, ...tallyColumns<(typeof c.byJobTitle)[number]>()]}
          />
        </Section>
      ) : null}

      <Section title="By document" count={c.byDocument.length}>
        <Table
          rows={c.byDocument}
          keyOf={(r) => r.label}
          empty="No document training is due yet."
          columns={[{ label: "Document", cell: (r) => (<><Link className="id" href={`/documents/${r.label}`}>{r.label}</Link><div className="small muted">{r.title}</div></>) }, ...tallyColumns<(typeof c.byDocument)[number]>()]}
        />
      </Section>

      <Section title="By person" count={c.byPerson.length}>
        <Table
          rows={c.byPerson}
          keyOf={(r) => r.hrId}
          empty="Nothing due yet."
          columns={[
            { label: "Person", cell: (r) => (<><Link href={`/training/record/${encodeURIComponent(r.hrId)}`}>{r.label}</Link><div className="small muted">{[r.jobTitle, r.department].filter(Boolean).join(" · ")}</div></>) },
            ...tallyColumns<(typeof c.byPerson)[number]>(),
          ]}
        />
      </Section>
    </>
  );
}
