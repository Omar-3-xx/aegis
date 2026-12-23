import Link from "next/link";
import { notFound } from "next/navigation";
import { openIssue, effectiveIssue, getDocumentById, issuesOf, pad } from "@/lib/documents";
import { headOf } from "@/lib/heads";
import { departments } from "@/lib/settings";
import { cameFromFor, EVERYONE, requestByNumber, seesRequest, SOON } from "@/lib/sop-requests";
import { cairoDay, showDate, showTime } from "@/lib/time";
import { getUser, listUsers } from "@/lib/users";
import { namesOf } from "@/lib/words";
import { db, requireUser } from "@/server/context";
import { TitleBlock } from "@/ui/bar";
import { PrintButton } from "@/ui/client";
import { Facts, PrintHead, Section } from "@/ui/ui";
import "../../../../navigator/navigator.css";
import { recordRequestPrint } from "../../actions";

export const metadata = { title: "QAS001-F01" };

/** One of a few, ticked or still to be ticked by hand. */
const Boxes = ({ of, is }: { of: string[]; is: string }) => (
  <span className="f01-boxes">
    {of.map((name) => (
      <span key={name} role="checkbox" aria-checked={name === is} aria-disabled="true">
        <i /> {name}
      </span>
    ))}
  </span>
);

/**
 * DC-44: QAS001-F01, Document Creation, Modification and Cancellation Request, with the fields of Quality's own form and in
 * their order, filled from the answers. What is decided and every signature are written on it by hand; a decision already
 * recorded is printed with its day.
 */
export default async function RequestPaper({ params }: { params: Promise<{ number: string }> }) {
  const user = await requireUser();
  const store = db();
  const r = requestByNumber(store, decodeURIComponent((await params).number));
  if (!r || !seesRequest(store, user, r)) notFound();
  const asker = getUser(store, r.asked_by)!;
  const doc = r.document_id ? getDocumentById(store, r.document_id) : null;
  // Once it is started, the issue that was opened from it; for a cancellation, the last issue that was in use.
  const last = doc ? issuesOf(store, doc.id).find((i) => i.status === "effective" || i.status === "obsolete") : null;
  const issue = r.issue_no ?? (doc && r.kind === "change" ? openIssue(store, doc.id)?.issue_no ?? (effectiveIssue(store, doc.id)?.issue_no ?? 0) + 1 : last?.issue_no);
  const head = headOf(listUsers(store), asker.department ?? "");
  const code = r.department && departments(store).find((d) => d.code === r.department)?.name;
  const from = cameFromFor(store, user, r);
  const decided = r.decision === "yes" ? "Approved" : r.decision === "no" ? "Rejected" : "";
  return (
    <div className="f01">
      <PrintHead title={`QAS001-F01, ${r.number}`} by={user.name} />
      <div className="acts noprint" style={{ marginBottom: 14 }}>
        <PrintButton record={recordRequestPrint.bind(null, r.number)} />
        <Link href={`/documents/requests/${r.number}`}>Back to the request</Link>
      </div>
      <TitleBlock cells={[["Form", "QAS001-F01"], ["Request", r.number], ["Date", showDate(cairoDay(r.asked_at))]]} />
      <Section title="Document Creation, Modification and Cancellation Request">
        <Facts
          none=""
          items={[
            ["Request type", <Boxes key="k" of={["Creation", "Modification", "Cancellation"]} is={{ new: "Creation", change: "Modification", cancel: "Cancellation" }[r.kind]} />],
            ["Department", code || asker.department || ""],
            ["Document type", r.type],
            ["Document code", r.code ?? r.issue_code ?? "Given by Document Control when it is started"],
            ["Issue No.", pad(issue ?? 1, 2)],
            ["Title of document", <b key="t">{r.title}</b>],
            ...(r.who.length ? [["Who will work by it", r.who.includes(EVERYONE) ? "Everyone" : namesOf(r.who)] as [string, string]] : []),
            ...(r.kind === "cancel" ? [] : [["How soon", SOON[r.soon]] as [string, string]]),
            ...(from ? [["It came from", from] as [string, string]] : []),
            ["Justification of request", <span key="w" dir="auto" style={{ whiteSpace: "pre-line" }}>{r.why}</span>],
          ]}
        />
        <div className="f01-sign">
          <div>
            <b>Requested by</b>
            <p>{asker.name}, {asker.job_title}</p>
            <span className="ink-line" />
            <small>Signature and date</small>
          </div>
          <div>
            <b>Department head</b>
            <p>{head ? `${head.name}, ${head.job_title}` : " "}</p>
            <span className="ink-line" />
            <small>Signature and date</small>
          </div>
        </div>
      </Section>
      <Section title="Quality Assurance Decision">
        <Facts
          none=""
          items={[
            ["Decision", <Boxes key="d" of={["Approved", "Rejected"]} is={decided} />],
            ["Justification, if needed", r.reason ? <span dir="auto" style={{ whiteSpace: "pre-line" }}>{r.reason}</span> : r.decision ? "" : <span key="b"><span className="ink-line" /><span className="ink-line" /></span>],
            ...(r.decided_at ? [["Recorded in AEGIS", `${r.decider}, ${showTime(r.decided_at)}`] as [string, string]] : []),
          ]}
        />
        <div className="f01-sign">
          <div>
            <b>QA manager</b>
            <p>{r.decider ?? " "}</p>
            <span className="ink-line" />
            <small>Signature and date</small>
          </div>
        </div>
      </Section>
      <p className="small muted" style={{ marginTop: 18 }}>
        Every time is Cairo time. Paper period: the signed paper original is the official record.
      </p>
    </div>
  );
}
