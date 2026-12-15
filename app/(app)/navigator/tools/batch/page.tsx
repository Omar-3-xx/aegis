import Link from "next/link";
import { db, requireCan } from "@/server/context";
import { ActionForm } from "@/ui/client";
import { Section } from "@/ui/bar";
import { Table } from "@/ui/ui";
import { batchAction } from "../actions";

export const metadata = { title: "Batch upload" };

/** NV-02: several draft PDFs at once, each to the open Draft whose code is in its name. */
export default async function Batch() {
  await requireCan("manageDocuments");
  const drafts = db().prepare(
    "SELECT d.code, d.title, i.issue_no, i.file_sha256 IS NOT NULL AS has_file FROM issues i JOIN documents d ON d.id = i.document_id WHERE i.status = 'draft' AND d.cancelled = 0 ORDER BY d.code",
  ).all() as { code: string; title: string; issue_no: number; has_file: number }[];
  return (
    <>
      <Section title="Batch Upload">
        <ActionForm action={batchAction}>
          <label className="fld">
            <span>The draft PDFs</span>
            <input type="file" name="files" accept="application/pdf,.pdf" multiple required />
            <small>Each file goes to the open Draft whose code is in the file name, for example QAS004 issue 01.pdf. At most 25 MB together. A new document is created first, so it has its code and its request.</small>
          </label>
          <button className="btn" type="submit">
            Attach them
          </button>
        </ActionForm>
      </Section>
      <Section title="Open Drafts" count={drafts.length}>
        <Table
          rows={drafts}
          keyOf={(d) => d.code}
          empty="No Draft is open."
          columns={[
            { label: "Code", width: "10rem", cell: (d) => <Link className="id" href={`/documents/${d.code}`}>{d.code}</Link> },
            { label: "Title", cell: (d) => d.title },
            { label: "Issue", width: "5rem", cell: (d) => String(d.issue_no).padStart(2, "0") },
            { label: "Draft PDF", width: "9rem", cell: (d) => (d.has_file ? "Attached" : <span className="muted">Not yet</span>) },
          ]}
        />
      </Section>
    </>
  );
}
