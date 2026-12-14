import Link from "next/link";
import { jobTitles, matrix, matrixGaps } from "@/lib/training";
import { can } from "@/lib/users";
import { countOf } from "@/lib/words";
import { db, requireAny } from "@/server/context";
import { ActionForm } from "@/ui/client";
import { PageHead, Section, Table } from "@/ui/ui";
import { addMatrixAction, removeMatrixAction } from "../actions";

export const metadata = { title: "Training matrix" };

export default async function Matrix() {
  const user = await requireAny("manageTraining", "seeOverdue");
  const store = db();
  const edit = can(user, "manageTraining");
  const rows = matrix(store);
  const titles = jobTitles(store);
  const gaps = matrixGaps(store);
  const docs = store
    .prepare("SELECT d.id, d.code, d.title FROM documents d WHERE d.cancelled = 0 ORDER BY d.code")
    .all() as { id: number; code: string; title: string }[];
  const byTitle = new Map<string, typeof rows>();
  for (const r of rows) byTitle.set(r.job_title, [...(byTitle.get(r.job_title) ?? []), r]);

  return (
    <>
      <PageHead
        eyebrow="Training · QAS002"
        title={
          <>
            The training <em>matrix</em>
          </>
        }
        lead="Which documents each job title must read and confirm. A joiner, a mover and the 1 July refresher are assigned from this list. Every change is recorded with its reason."
      >
        <p className="small" style={{ marginTop: 10 }}>
          <Link href="/training">Back to training</Link>
        </p>
      </PageHead>

      {gaps.titles.length || gaps.documents.length ? (
        <div className="note">
          {gaps.titles.length ? (
            <p style={{ margin: "0 0 6px" }}>
              <b>Job titles with no document:</b> {gaps.titles.join(", ")}.
            </p>
          ) : null}
          {gaps.documents.length ? (
            <p style={{ margin: 0 }}>
              <b>Effective documents no job title needs:</b> {gaps.documents.map((d) => d.code).join(", ")}.
            </p>
          ) : null}
        </div>
      ) : null}

      {edit ? (
        <Section title="Add a document to a job title">
          <ActionForm action={addMatrixAction}>
            <div className="row">
              <label className="fld">
                <span>Job title</span>
                <select name="jobTitle">
                  {titles.map((t) => (
                    <option key={t}>{t}</option>
                  ))}
                </select>
              </label>
              <label className="fld">
                <span>Or a job title not listed</span>
                <input name="newTitle" />
              </label>
            </div>
            <label className="fld">
              <span>Document</span>
              <select name="document" required>
                {docs.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.code} · {d.title}
                  </option>
                ))}
              </select>
            </label>
            <label className="fld">
              <span>Reason</span>
              <input name="reason" required />
            </label>
            <button className="btn" type="submit">
              Add
            </button>
          </ActionForm>
        </Section>
      ) : null}

      {[...byTitle].map(([title, items]) => (
        <Section key={title} title={title} count={countOf(items.length, "document")}>
          <Table
            rows={items}
            keyOf={(r) => r.document_id}
            empty=""
            columns={[
              { label: "Code", width: "11rem", cell: (r) => <Link className="id" href={`/documents/${r.code}`}>{r.code}</Link> },
              { label: "Title", cell: (r) => r.title },
              ...(edit
                ? [
                    {
                      label: "Remove",
                      width: "17rem",
                      cell: (r: (typeof items)[number]) => (
                        <ActionForm action={removeMatrixAction.bind(null, r.job_title, r.document_id)} className="acts">
                          <input name="reason" placeholder="Reason" required aria-label="Reason" style={{ flex: "1 1 8rem", width: "auto" }} />
                          <button className="btn ghost small" type="submit">
                            Remove
                          </button>
                        </ActionForm>
                      ),
                    },
                  ]
                : []),
            ]}
          />
        </Section>
      ))}
      {!rows.length ? <p className="empty">The matrix is empty.</p> : null}
    </>
  );
}
