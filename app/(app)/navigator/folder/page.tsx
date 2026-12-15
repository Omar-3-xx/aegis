import Link from "next/link";
import { notFound } from "next/navigation";
import { findFolder, folderAccess, navigatorTree, type TreeFolder } from "@/lib/navigator";
import { ROLES } from "@/lib/store/schema";
import { listUsers, ROLE_LABELS } from "@/lib/users";
import { db, requireCan } from "@/server/context";
import { ActionForm } from "@/ui/client";
import { Section } from "@/ui/bar";
import { Table } from "@/ui/ui";
import { removeFolderAction, saveFolderAction, unlinkAction } from "../actions";

export const metadata = { title: "Folder" };

/** The places a new folder may go: the top, a department, or another of Document Control's folders. */
function places(tree: TreeFolder[], above = ""): { key: string; name: string }[] {
  return tree.flatMap((f) => (f.key.startsWith("kind:") ? [] : [{ key: f.key, name: `${above}${f.name}` }, ...places(f.folders, `${above}${f.name} / `)]));
}

/** NV-02: Document Control's own folders: added, renamed, limited to some people, and removed when empty. */
export default async function FolderPage({ searchParams }: { searchParams: Promise<{ under?: string; id?: string }> }) {
  const user = await requireCan("manageDocuments");
  const store = db();
  const { under = "", id } = await searchParams;
  const tree = navigatorTree(store, user);
  const found = id ? findFolder(tree, `own:${id}`) : null;
  if (id && !found) notFound();
  const folder = found?.folder ?? null;
  const ownId = folder?.ownId ?? null;
  const access = ownId ? folderAccess(store, ownId) : { roles: [], jobTitles: [] };
  const limited = access.roles.length + access.jobTitles.length > 0;
  const titles = [...new Set([...listUsers(store).filter((u) => u.status === "active").map((u) => u.job_title), ...access.jobTitles])].sort();

  return (
    <>
      <Section title={folder ? `Edit Folder: ${folder.name}` : "New Folder"}>
        {found ? <p className="small muted">{found.path.join(" / ")}</p> : null}
        <ActionForm action={saveFolderAction.bind(null, ownId)}>
          {folder ? null : (
            <label className="fld">
              <span>Where</span>
              <select name="under" defaultValue={under}>
                <option value="">At the top of the Navigator</option>
                {places(tree).map((p) => (
                  <option key={p.key} value={p.key}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label className="fld">
            <span>Name</span>
            <input name="name" defaultValue={folder?.name} minLength={2} maxLength={80} required />
          </label>
          <div className="checks">
            <label className="check">
              <input type="radio" name="who" value="all" defaultChecked={!limited} />
              <span>Everyone sees this folder</span>
            </label>
            <label className="check">
              <input type="radio" name="who" value="some" defaultChecked={limited} />
              <span>Only the roles and job titles chosen below</span>
            </label>
          </div>
          <details className="panel" open={limited}>
            <summary>Roles and job titles</summary>
            <div className="checks">
              {ROLES.filter((r) => r !== "employee").map((r) => (
                <label className="check" key={r}>
                  <input type="checkbox" name="role" value={r} defaultChecked={access.roles.includes(r)} />
                  <span>{ROLE_LABELS[r]}</span>
                </label>
              ))}
            </div>
            <div className="checks">
              {titles.map((t) => (
                <label className="check" key={t}>
                  <input type="checkbox" name="jobTitle" value={t} defaultChecked={access.jobTitles.includes(t)} />
                  <span>{t}</span>
                </label>
              ))}
            </div>
          </details>
          <p className="small muted">Limiting a folder hides the folder, not a document: each person still opens every document their role allows, from its department or the search.</p>
          <label className="fld">
            <span>Reason</span>
            <input name="reason" minLength={5} required />
          </label>
          <button className="btn" type="submit">
            {folder ? "Save" : "Add the folder"}
          </button>
        </ActionForm>
      </Section>

      {folder && ownId ? (
        <>
          <Section title="Documents Linked Here" count={folder.docs.length}>
            <Table
              rows={folder.docs}
              keyOf={(d) => d.code}
              empty="No document is linked into this folder yet."
              columns={[
                { label: "Code", width: "11rem", cell: (d) => <Link className="id" href={`/navigator?doc=${d.code}`}>{d.shownCode}</Link> },
                { label: "Title", cell: (d) => d.title },
                {
                  label: "Link",
                  width: "9rem",
                  cell: (d) => (
                    <ActionForm className="inline" action={unlinkAction.bind(null, ownId, d.code)}>
                      <button className="btn ghost small" type="submit">
                        Remove link
                      </button>
                    </ActionForm>
                  ),
                },
              ]}
            />
            <p>
              <Link href={`/navigator/link?folder=${ownId}`}>Link a document into this folder</Link>
            </p>
          </Section>
          <Section title="Remove This Folder">
            <p className="small">Only an empty folder can be removed. Its record stays in the audit trail, and no document is touched.</p>
            <ActionForm action={removeFolderAction.bind(null, ownId)} confirm={`Remove the folder ${folder.name}?`}>
              <label className="fld">
                <span>Reason</span>
                <input name="reason" minLength={5} required />
              </label>
              <button className="btn warn" type="submit">
                Remove the folder
              </button>
            </ActionForm>
          </Section>
        </>
      ) : null}
    </>
  );
}
