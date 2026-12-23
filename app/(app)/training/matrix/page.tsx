import Link from "next/link";
import { opensDocument } from "@/lib/documents";
import { cellKey, jobTitles, matrix, matrixDocuments, matrixGaps, NEW_TITLE } from "@/lib/training";
import { can } from "@/lib/users";
import { countOf } from "@/lib/words";
import { db, requireAny } from "@/server/context";
import { checkMatrixAction } from "@/server/claude-advice";
import { ClaudeCheck } from "@/ui/claude-advice";
import { ActionForm } from "@/ui/client";
import { PageHead, Section } from "@/ui/ui";
import { addMatrixAction, saveMatrixAction } from "../actions";

export const metadata = { title: "Training matrix" };

/**
 * TR-01, GEN-06: the matrix read and kept as one grid, job titles by documents, saved at once with one reason for every
 * change. The ease-of-use audit of 19 December 2026 found a reason box on every row and no grid.
 */
export default async function Matrix() {
  const user = await requireAny("manageTraining", "seeOverdue");
  const store = db();
  const edit = can(user, "manageTraining");
  // DC-09, AC-07: the grid holds the documents its reader may open, so the Inspector reads those that are or were in use.
  const shown = matrixDocuments(store).filter((d) => opensDocument(store, user, d.id));
  const rows = matrix(store).filter((r) => shown.some((d) => d.id === r.document_id));
  const titles = jobTitles(store);
  const gaps = matrixGaps(store);
  const docs = store
    .prepare("SELECT d.id, d.code, d.title FROM documents d WHERE d.cancelled = 0 ORDER BY d.code")
    .all() as { id: number; code: string; title: string }[];
  const has = new Set(rows.map((r) => cellKey(r.document_id, r.job_title)));
  const perTitle = (t: string) => rows.filter((r) => r.job_title === t).length;

  const grid = (
    <div className="matrix-grid">
      <table>
        <thead>
          <tr>
            <th scope="col" className="doc">
              Document
            </th>
            {titles.map((t) => (
              <th key={t} scope="col" className="jt">
                <span>{t}</span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {shown.map((d) => (
            <tr key={d.id}>
              <th scope="row" className="doc">
                <Link className="id" href={`/documents/${d.code}`}>
                  {d.code}
                </Link>{" "}
                <span className="muted">{d.title}</span>
              </th>
              {titles.map((t, i) => (
                <td key={t}>
                  {edit ? (
                    <input type="checkbox" name="cell" value={`${d.id}:${i}`} defaultChecked={has.has(cellKey(d.id, t))} aria-label={`${d.code} for ${t}`} />
                  ) : has.has(cellKey(d.id, t)) ? (
                    <span className="mark" role="img" aria-label={`${t} reads ${d.code}`}>
                      ■
                    </span>
                  ) : null}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <th scope="row" className="doc">
              Documents
            </th>
            {titles.map((t) => (
              <td key={t}>{perTitle(t)}</td>
            ))}
          </tr>
        </tfoot>
      </table>
    </div>
  );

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
          {edit && gaps.titles.length ? (
            <ClaudeCheck
              action={checkMatrixAction}
              label="Find the same job written another way"
              intro="Claude pairs each job title with no document with a job title that has documents and is plainly the same job, such as an abbreviation or another spelling."
              none="None of them is another job's title written another way."
            />
          ) : null}
          {gaps.documents.length ? (
            <p style={{ margin: 0 }}>
              <b>Effective documents no job title needs:</b> {gaps.documents.map((d) => d.code).join(", ")}.
            </p>
          ) : null}
        </div>
      ) : null}

      {titles.length && shown.length ? (
        <Section title="Who reads what" count={`${countOf(titles.length, "job title")} · ${countOf(shown.length, "document")}`}>
          {edit ? (
            <ActionForm action={saveMatrixAction}>
              <p className="small">Tick a box for a job title that must read the document, clear it for one that no longer must. Then give one reason and save every change at once.</p>
              {titles.map((t) => (
                <input key={t} type="hidden" name="title" value={t} />
              ))}
              {shown.map((d) => (
                <input key={d.id} type="hidden" name="doc" value={d.id} />
              ))}
              {grid}
              <label className="fld">
                <span>Why it changes</span>
                <input name="reason" placeholder="Such as: QAS015 now applies to the store team." />
              </label>
              <button className="btn" type="submit">
                Save the changes
              </button>
            </ActionForm>
          ) : (
            grid
          )}
        </Section>
      ) : (
        <p className="empty">The matrix is empty.</p>
      )}

      {edit ? (
        <Section title="A new job title, or a document not in the grid">
          <ActionForm action={addMatrixAction}>
            <label className="fld">
              <span>Job title</span>
              <select name="jobTitle" required defaultValue="">
                <option value="" disabled>
                  Choose
                </option>
                {titles.map((t) => (
                  <option key={t}>{t}</option>
                ))}
                <option value={NEW_TITLE}>A job title not listed</option>
              </select>
            </label>
            <div className="if-new-title">
              <label className="fld">
                <span>The new job title</span>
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
              <span>Why it is added</span>
              <input name="reason" required />
            </label>
            <button className="btn" type="submit">
              Add
            </button>
          </ActionForm>
        </Section>
      ) : null}
    </>
  );
}
