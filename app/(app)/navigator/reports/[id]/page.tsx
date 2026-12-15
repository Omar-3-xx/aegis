import Link from "next/link";
import { notFound } from "next/navigation";
import { runReport, type ReportRow } from "@/lib/reports";
import { departments } from "@/lib/settings";
import { nowIso, showTime } from "@/lib/time";
import { countOf } from "@/lib/words";
import { db, requireUser } from "@/server/context";
import { PrintButton } from "@/ui/client";
import { RefreshButton } from "@/ui/refresh";
import { Section } from "@/ui/bar";
import { PrintHead, Table } from "@/ui/ui";
import { recordListPrint } from "../../../documents/actions";

export const metadata = { title: "Report" };

/** A day, as AEGIS writes it: it stays on one line. */
const DAY = /^\d{1,2} [A-Z][a-z]{2} \d{4}$/;

/** NV-08: a report, read from the records now. Its print and its CSV are recorded. */
export default async function ReportPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ dept?: string }> }) {
  const user = await requireUser();
  const store = db();
  const { id } = await params;
  const depts = departments(store);
  const asked = (await searchParams).dept ?? "";
  const dept = depts.find((d) => d.code === asked);
  const report = runReport(store, user, id, dept?.code);
  if (!report) notFound();
  const name = `${report.title}${report.byDepartment && dept ? `, ${dept.name}` : ""}`;
  return (
    <>
      <PrintHead title={name} by={user.name} />
      <Section title={name} count={countOf(report.rows.length, "row")} tools={<RefreshButton />}>
        <p className="small muted">
          {report.about} Run by {user.name} on {showTime(nowIso())}.
        </p>
        <form className="f wide noprint" method="get" style={{ marginBottom: 14 }}>
          <div className="acts">
            {report.byDepartment ? (
              <>
                <select name="dept" defaultValue={dept?.code ?? ""} aria-label="Department" style={{ width: "auto", maxWidth: "100%" }}>
                  <option value="">All departments</option>
                  {depts.map((d) => (
                    <option key={d.code} value={d.code}>
                      {d.name}
                    </option>
                  ))}
                </select>
                <button className="btn ghost" type="submit">
                  Show
                </button>
              </>
            ) : null}
            <PrintButton record={recordListPrint.bind(null, `report ${name}`)} />
            <a className="btn ghost" href={`/navigator/reports/${report.id}/csv${dept ? `?dept=${dept.code}` : ""}`}>
              Export as CSV
            </a>
          </div>
        </form>
        <div className={report.columns.length > 7 ? "report many" : "report"}>
          <Table
            rows={report.rows.map((r, i) => ({ ...r, i }))}
            keyOf={(r) => r.i}
            empty="Nothing to show."
            columns={report.columns.map((label, n) => ({
              label,
              cell: (r: ReportRow) => {
                const text = r.cells[n] || "";
                if (n === 0 && r.href) return <Link className={report.columns[0] === "Code" ? "id" : undefined} href={r.href}>{text}</Link>;
                return r.late && /due|days|review by|overdue|answered/i.test(label) ? <b style={{ color: "var(--sig)" }}>{text}</b> : DAY.test(text) ? <span className="day">{text}</span> : text;
              },
            }))}
          />
        </div>
      </Section>
    </>
  );
}
