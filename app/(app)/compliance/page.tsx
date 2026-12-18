import { complianceMatrix } from "@/lib/compliance";
import { showDate, showTime } from "@/lib/time";
import { APP_VERSION } from "@/lib/version";
import { requireCan } from "@/server/context";
import { PrintButton } from "@/ui/client";
import { PageHead, PrintHead, Section, Table, Tag } from "@/ui/ui";
import { recordListPrint } from "../documents/actions";

export const metadata = { title: "Compliance matrix" };

const KIND: Record<string, string> = { Passed: "passed", Failed: "failed", "Not run": "open", "By inspection": "no_change", "By procedure": "no_change" };

export default async function Compliance() {
  const user = await requireCan("readCompliance");
  const m = complianceMatrix();
  const groups = [...new Set(m.rows.map((r) => r.group))];
  const print = recordListPrint.bind(null, "compliance matrix");

  return (
    <>
      <PrintHead title="Compliance matrix" by={user.name} />
      <PageHead
        eyebrow={`Compliance · ${m.document} issue ${m.issue}`}
        title={
          <>
            Each requirement, <em>and its proof.</em>
          </>
        }
        lead={`Every requirement of the user requirements specification, the function that meets it, its tests and their latest result. ${m.reviewedBy ? `The trace was last reviewed on ${showDate(m.reviewedOn)} by ${m.reviewedBy}.` : `The trace was drafted on ${showDate(m.reviewedOn)} and waits for the Quality Approver review in validation.`}`}
      >
        <p className="acts noprint" style={{ marginTop: 14 }}>
          <PrintButton record={print} label="Print the matrix" />
        </p>
      </PageHead>

      <div className="figs">
        <div className="fig">
          <b className="ink">{m.totals.requirements}</b>
          <span className="micro">Requirements</span>
        </div>
        <div className="fig">
          <b className="ink">{m.totals.passed}</b>
          <span className="micro">Passed by test</span>
        </div>
        <div className="fig">
          <b className={m.totals.failed ? undefined : "ink"}>{m.totals.failed}</b>
          <span className="micro">Failed</span>
        </div>
        <div className="fig">
          <b className="ink">{m.totals.other}</b>
          <span className="micro">By inspection or procedure</span>
        </div>
      </div>
      <p className="small muted">
        {m.lastRun ? `Latest test run: ${showTime(m.lastRun)}` : "No test run is recorded yet."}
        {m.lastRun && (m.run ? `, on release ${m.run.release}, commit ${m.run.commit.slice(0, 7)}${m.run.uncommitted ? ", with changes not yet committed" : ""}.` : ", on a release it does not name.")} Formal validation (AEGIS-VP-001) adds the signed test scripts to this evidence.
      </p>
      {m.lastRun && m.run?.release !== APP_VERSION ? (
        <p className="small">
          <b>These results are not of the running release ({APP_VERSION}).</b> They are not evidence for it until the tests are run again on it.
        </p>
      ) : null}

      {groups.map((g) => {
        const rows = m.rows.filter((r) => r.group === g);
        return (
          <Section key={g} title={g} count={rows.length}>
            <Table
              rows={rows}
              keyOf={(r) => r.id}
              empty=""
              columns={[
                { label: "Id", width: "5.5rem", cell: (r) => <span className="id">{r.id}</span> },
                { label: "Requirement", cell: (r) => (<>{r.text}<div className="small muted">Met by: {r.meets}</div></>) },
                { label: "Risk", width: "6.5rem", cell: (r) => (<><span className="small">{r.criticality}</span><div className="small muted">{r.depth}</div></>) },
                {
                  label: "Evidence",
                  width: "15rem",
                  cell: (r) => (
                    <>
                      <Tag kind={KIND[r.result]}>{r.result}</Tag>
                      <div className="small muted">
                        {r.tests.length ? `${r.tests.filter((t) => t.status === "passed").length} of ${r.tests.length} tests passed` : r.evidence ?? ""}
                      </div>
                    </>
                  ),
                },
              ]}
            />
          </Section>
        );
      })}
    </>
  );
}
