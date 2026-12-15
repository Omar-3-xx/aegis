import Link from "next/link";
import { notFound } from "next/navigation";
import { codesIn, findFolder, navigatorTree } from "@/lib/navigator";
import { db, requireCan } from "@/server/context";
import { ActionForm } from "@/ui/client";
import { Section } from "@/ui/bar";
import { linkAction } from "../actions";

export const metadata = { title: "Link a document" };

/** NV-02: one document in as many folders as it is needed in, kept once. */
export default async function LinkPage({ searchParams }: { searchParams: Promise<{ folder?: string }> }) {
  const user = await requireCan("manageDocuments");
  const store = db();
  const found = findFolder(navigatorTree(store, user), `own:${(await searchParams).folder ?? ""}`);
  if (!found?.folder.ownId) notFound();
  const here = codesIn({ ...found.folder, folders: [] });
  const docs = (store.prepare("SELECT code, title FROM documents WHERE cancelled = 0 ORDER BY code").all() as { code: string; title: string }[]).filter((d) => !here.has(d.code));
  return (
    <Section title={`Link a Document into ${found.folder.name}`}>
      <p className="small muted">{found.path.join(" / ")}</p>
      <ActionForm action={linkAction.bind(null, found.folder.ownId)}>
        <label className="fld">
          <span>Document</span>
          <select name="code" required defaultValue="">
            <option value="" disabled>
              Choose a document
            </option>
            {docs.map((d) => (
              <option key={d.code} value={d.code}>
                {d.code} {d.title}
              </option>
            ))}
          </select>
          <small>The document stays in its department. This folder holds a link to it, always to the Effective issue.</small>
        </label>
        <div className="acts">
          <button className="btn" type="submit">
            Link it here
          </button>
          <Link className="btn ghost" href={`/navigator?folder=own:${found.folder.ownId}`}>
            Open the folder
          </Link>
        </div>
      </ActionForm>
    </Section>
  );
}
