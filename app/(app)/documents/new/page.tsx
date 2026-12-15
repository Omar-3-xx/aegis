import { RETENTION_LABELS } from "@/lib/documents";
import { departments } from "@/lib/settings";
import { DOC_TYPES } from "@/lib/store/schema";
import { listUsers } from "@/lib/users";
import { db, requireCan } from "@/server/context";
import { ActionForm } from "@/ui/client";
import { PageHead } from "@/ui/ui";
import { createDocumentAction } from "../actions";

export const metadata = { title: "New document" };

export default async function NewDocument({ searchParams }: { searchParams: Promise<{ dept?: string; type?: string; parent?: string }> }) {
  await requireCan("manageDocuments");
  const store = db();
  const given = await searchParams; // the Navigator opens this form at the folder or document it was asked from
  const people = listUsers(store).filter((u) => u.status === "active");
  const parents = store
    .prepare("SELECT code, title FROM documents WHERE type IN ('SOP', 'Policy', 'Manual') AND cancelled = 0 ORDER BY code")
    .all() as { code: string; title: string }[];
  const parent = parents.some((p) => p.code === given.parent) ? given.parent : "";
  const dept = parent ? parent.slice(0, 2) : departments(store).find((d) => d.code === given.dept)?.code;
  return (
    <>
      <PageHead
        eyebrow="Document control · QAS001"
        title={
          <>
            A new <em>controlled document</em>
          </>
        }
        lead="AEGIS gives the next free code when you create it. A code is never given twice, even after a document is cancelled. The document starts as issue 01, Draft."
      />
      <ActionForm action={createDocumentAction}>
        <div className="row">
          <label className="fld">
            <span>Kind</span>
            <select name="type" defaultValue={DOC_TYPES.find((t) => t === given.type) ?? "SOP"} required>
              <option value="SOP">SOP</option>
              <option value="Form">Form</option>
              <option value="Policy">Policy</option>
              <option value="Manual">Manual</option>
              <option value="Report">Report</option>
              <option value="Appendix">Appendix</option>
            </select>
          </label>
          <label className="fld">
            <span>Department</span>
            <select name="department" defaultValue={dept} required>
              {departments(store).map((d) => (
                <option key={d.code} value={d.code}>
                  {d.name}
                </option>
              ))}
            </select>
            <small>For a form or an appendix, the department of the document it belongs to is used.</small>
          </label>
        </div>
        <label className="fld">
          <span>Belongs to (forms and appendices only)</span>
          <select name="parent" defaultValue={parent}>
            <option value="">Stands on its own</option>
            {parents.map((p) => (
              <option key={p.code} value={p.code}>
                {p.code} · {p.title}
              </option>
            ))}
          </select>
        </label>
        <label className="fld">
          <span>Title</span>
          <input name="title" required minLength={3} />
        </label>
        <div className="row">
          <label className="fld">
            <span>Process owner</span>
            <input name="owner" required />
            <small>The job title that owns the process, for example Quality Assurance Manager.</small>
          </label>
          <label className="fld">
            <span>Author</span>
            <select name="author" required>
              {people.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name} · {u.job_title}
                </option>
              ))}
            </select>
          </label>
        </div>
        <label className="fld">
          <span>Retention class</span>
          <select name="retention" defaultValue="standard" required>
            {Object.entries(RETENTION_LABELS).map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
          <small>Choose the longest that applies.</small>
        </label>
        <div className="row">
          <label className="fld">
            <span>QAS001-F01 request reference</span>
            <input name="request" required />
          </label>
          <label className="fld">
            <span>Why it is needed</span>
            <input name="summary" placeholder="New document." />
          </label>
        </div>
        <button className="btn" type="submit">
          Create the document
        </button>
      </ActionForm>
    </>
  );
}
