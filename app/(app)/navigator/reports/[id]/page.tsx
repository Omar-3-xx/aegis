import Link from "next/link";
import { notFound } from "next/navigation";
import { periodText, runReport, type ReportRow } from "@/lib/reports";
import { departments } from "@/lib/settings";
import { cairoDay, isDay, nowIso, showTime } from "@/lib/time";
import { countOf } from "@/lib/words";
import { db, requireUser } from "@/server/context";
import { PrintButton } from "@/ui/client";
import { RefreshButton } from "@/ui/refresh";
import { Section } from "@/ui/bar";
import { PrintHead, Table } from "@/ui/ui";
import { recordListPrint } from "../../../documents/actions";

export const metadata = { title: "Report" };

/** A day, or a figure such as "2 of 3": both stay on one line. */
const DAY = /^(\d{1,2} [A-Z][a-z]{2} \d{4}|\d+ of \d+)$/;

/** NV-08: a report, read from the records now. Its print and its CSV are recorded. */
export default async function ReportPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ dept?: string; from?: string; to?: string }> }) {
  const user = await requireUser();
  const store = db();
  const { id } = await params;
  const depts = departments(store);
  const asked = await searchParams;
  const dept = depts.find((d) => d.code === asked.dept);
  const day = (v?: string) => (v && isDay(v) ? v : "");
  const period = { from: day(asked.from), to: day(asked.to) };
  const report = runReport(store, user, id, dept?.code, cairoDay(), period);
  if (!report) notFound();
  const name = `${report.title}${report.byDepartment && dept ? `, ${dept.name}` : ""}${report.byPeriod && periodText(period) ? `, ${periodText(period)}` : ""}`;
  const query = new URLSearchParams({ ...(report.byDepartment && dept ? { dept: dept.code } : {}), ...(report.byPeriod && period.from ? { from: period.from } : {}), ...(report.byPeriod && period.to ? { to: period.to } : {}) }).toString();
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
            {report.byPeriod ? (
              <>
                <label className="check" style={{ alignItems: "center" }}>
                  <span>From</span>
                  <input type="date" name="from" defaultValue={period.from} style={{ width: "auto", marginTop: 0 }} />
                </label>
                <label className="check" style={{ alignItems: "center" }}>
                  <span>to</span>
                  <input type="date" name="to" defaultValue={period.to} style={{ width: "auto", marginTop: 0 }} />
                </label>
                <button className="btn ghost" type="submit">
                  Show
                </button>
              </>
            ) : null}
            <PrintButton record={recordListPrint.bind(null, `report ${name}`)} />
            <a className="btn ghost" href={`/navigator/reports/${report.id}/csv${query ? `?${query}` : ""}`}>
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
                return r.late && /due|days|review by|overdue|answered|target/i.test(label) ? <b style={{ color: "var(--sig)" }}>{text}</b> : DAY.test(text) ? <span className="day">{text}</span> : text;
              },
            }))}
          />
        </div>
      </Section>
    </>
  );
}
