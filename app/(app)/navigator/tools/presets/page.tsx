import { navigatorTree, quickLinks, type TreeFolder } from "@/lib/navigator";
import { db, requireCan } from "@/server/context";
import { ActionForm } from "@/ui/client";
import { Section } from "@/ui/bar";
import { Table } from "@/ui/ui";
import { presetAction } from "../../actions";
import { addPresetAction } from "../actions";

export const metadata = { title: "Quick links for all" };

const paths = (tree: TreeFolder[], above = ""): { key: string; name: string }[] => tree.flatMap((f) => [{ key: f.key, name: `${above}${f.name}` }, ...paths(f.folders, `${above}${f.name} / `)]);

/** NV-04: the quick links Document Control sets for everyone. */
export default async function Presets() {
  const user = await requireCan("manageDocuments");
  const store = db();
  const tree = navigatorTree(store, user);
  const rows = quickLinks(store, user, tree).filter((q) => q.preset);
  const free = paths(tree).filter((p) => !rows.some((r) => r.key === p.key));
  return (
    <Section title="Quick Links for All" count={rows.length}>
      <Table
        rows={rows}
        keyOf={(r) => r.key}
        empty="No folder is a quick link for everyone yet."
        columns={[
          { label: "Folder", cell: (r) => r.path },
          {
            label: "For everyone",
            width: "10rem",
            cell: (r) => (
              <ActionForm className="inline" action={presetAction.bind(null, r.key, false)}>
                <button className="btn ghost small" type="submit">
                  Remove
                </button>
              </ActionForm>
            ),
          },
        ]}
      />
      <div style={{ marginTop: 18 }}>
        <ActionForm action={addPresetAction}>
          <label className="fld">
            <span>Folder</span>
            <select name="folder" required>
              {free.map((p) => (
                <option key={p.key} value={p.key}>
                  {p.name}
                </option>
              ))}
            </select>
            <small>Each person sees it only if they can see the folder, and cannot take it out of their list.</small>
          </label>
          <button className="btn" type="submit">
            Make it a quick link for everyone
          </button>
        </ActionForm>
      </div>
    </Section>
  );
}
