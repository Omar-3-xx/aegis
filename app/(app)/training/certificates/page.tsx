import Link from "next/link";
import { addDays, cairoDay, showDate } from "@/lib/time";
import { isManagerOfAnyone } from "@/lib/training";
import { CERT_WARN_DAYS, CERTIFICATE_STATE, certificateState, listCertificates } from "@/lib/training-attempts";
import { subjectName } from "@/lib/training-tests";
import { can } from "@/lib/users";
import { db, requireUser } from "@/server/context";
import { PageHead, Section, Table, Tag } from "@/ui/ui";
import { CERTIFICATE_TAG } from "../parts";

export const metadata = { title: "Training certificates" };

export default async function Certificates({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const user = await requireUser();
  const store = db();
  const q = (await searchParams).q ?? "";
  const rows = listCertificates(store, user, q);
  const soon = addDays(cairoDay(), CERT_WARN_DAYS);
  const everyone = can(user, "seeOverdue");
  const team = !everyone && isManagerOfAnyone(store, user);

  return (
    <>
      <PageHead
        eyebrow="Training · QAS002"
        title={
          <>
            Training <em>certificates</em>
          </>
        }
        lead={`${everyone ? "Every certificate AEGIS has issued." : team ? "Your certificates and your team's." : "Your certificates."} One is made when a person passes a document's test and signs that they read it. It names the issue, so a new issue needs a new one.`}
      >
        <p className="acts" style={{ marginTop: 14 }}>
          <Link className="btn ghost" href="/training">
            Back to training
          </Link>
        </p>
      </PageHead>
      {everyone || team || rows.length > 8 || q ? (
        <form className="f" role="search">
          <div className="acts">
            <input type="search" name="q" defaultValue={q} aria-label="Find a certificate" placeholder="Name, document or number" style={{ flex: "1 1 14rem", width: "auto" }} />
            <button className="btn ghost" type="submit">
              Find
            </button>
          </div>
        </form>
      ) : null}
      <Section title="Certificates" count={rows.length}>
        <Table
          rows={rows}
          keyOf={(c) => c.id}
          empty={q ? "Nothing matches." : "No certificate yet."}
          dim={(c) => certificateState(c) !== "valid"}
          columns={[
            { label: "Number", width: "8.5rem", cell: (c) => <Link className="id" href={`/training/certificate/${c.number}`}>{c.number}</Link> },
            ...(everyone || team ? [{ label: "Person", width: "22%", cell: (c: (typeof rows)[number]) => c.name }] : []),
            { label: "Training", cell: (c) => (<>{c.code ? `${subjectName({ code: c.code, type: c.type, issue_no: c.issue_no })}: ` : ""}{c.title}</>) },
            { label: "Completed", width: "8rem", cell: (c) => showDate(c.completed_on) },
            { label: "Valid until", width: "8rem", cell: (c) => (c.valid_until ? showDate(c.valid_until) : "No end") },
            { label: "Score", width: "5rem", cell: (c) => `${c.score}%` },
            // TR-22: a valid certificate within the days Home warns of says so here too.
            { label: "Status", width: "9.5rem", cell: (c) => (certificateState(c) === "valid" && c.code && c.valid_until && c.valid_until <= soon ? <Tag kind="open">Expires soon</Tag> : <Tag kind={CERTIFICATE_TAG[certificateState(c)]}>{CERTIFICATE_STATE[certificateState(c)]}</Tag>) },
          ]}
        />
      </Section>
    </>
  );
}
