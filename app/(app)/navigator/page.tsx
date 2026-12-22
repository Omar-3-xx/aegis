import Link from "next/link";
import { redirect } from "next/navigation";
import { canGiveFeedback } from "@/lib/feedback";
import { favourites, findFolder, navigatorTree, quickLinks, recentlyViewed, visibleDocuments, type SeenDocument, type TreeDocument, type TreeFolder } from "@/lib/navigator";
import { showDate } from "@/lib/time";
import { can } from "@/lib/users";
import { countOf } from "@/lib/words";
import { db, requireUser } from "@/server/context";
import { RefreshButton } from "@/ui/refresh";
import { Icon } from "@/ui/icons";
import { Section } from "@/ui/bar";
import { DocumentTree } from "@/ui/shell";
import { PageHead, Table, Tag } from "@/ui/ui";

export async function generateMetadata({ searchParams }: { searchParams: Promise<{ doc?: string }> }) {
  const { doc } = await searchParams;
  return { title: typeof doc === "string" && doc ? doc.toUpperCase() : "Documents by department" };
}

/** NV-01, NV-03, NV-04: every document this person may see, by department; or the contents of one folder. The same page for everyone. */
export default async function Navigator({ searchParams }: { searchParams: Promise<{ doc?: string; folder?: string }> }) {
  const user = await requireUser();
  const store = db();
  const { doc, folder } = await searchParams;
  // A document has one page, where it is read too (the ease-of-use audit of 19 December 2026).
  if (typeof doc === "string" && doc.trim()) redirect(`/documents/${encodeURIComponent(doc.trim().toUpperCase())}?read=1#read`);
  const docs = visibleDocuments(store, user);
  const tree = navigatorTree(store, user, docs);
  const controller = can(user, "manageDocuments");
  if (typeof folder === "string" && folder) {
    const found = findFolder(tree, folder);
    if (!found) {
      return (
        <Section title="Not in your documents">
          <p>That folder is not there any more, or it holds nothing you may open.</p>
          <p>
            <Link href="/navigator">Every document, by department</Link>
          </p>
        </Section>
      );
    }
    return <FolderView folder={found.folder} path={found.path} docs={docs} controller={controller} />;
  }
  return (
    <>
      <PageHead
        eyebrow="Documents"
        title={
          <>
            Every document, <em>by department.</em>
          </>
        }
      />
      <div className="library">
        <DocumentTree
          tree={tree}
          quick={quickLinks(store, user, tree)}
          favourites={favourites(store, user, docs)}
          recent={recentlyViewed(store, user, docs)}
          rights={{ controller, feedback: canGiveFeedback(user) }}
        />
      </div>
    </>
  );
}

type Row = { d: TreeDocument; under: boolean };

/** A document is followed by its own forms and appendices, as in the tree. */
const rowsOf = (f: TreeFolder): Row[] => f.docs.flatMap((d): Row[] => [{ d, under: false }, ...d.docs.map((c) => ({ d: c, under: true }))]);

function Register({ rows, dates }: { rows: Row[]; dates: Map<string, string | null> }) {
  return (
    <Table
      rows={rows}
      keyOf={(r) => r.d.code}
      empty="This folder is empty."
      columns={[
        { label: "Code", width: "11rem", cell: ({ d, under }) => <Link className="id" style={under ? { paddingLeft: 14 } : undefined} href={`/documents/${d.code}`}>{d.shownCode}</Link> },
        { label: "Title", cell: ({ d }) => <Link className="plain" href={`/documents/${d.code}`}>{d.title}</Link> },
        { label: "Kind", width: "7rem", cell: ({ d }) => d.type },
        { label: "Status", width: "8.5rem", cell: ({ d }) => <Tag kind={d.status}>{d.statusLabel}</Tag> },
        { label: "Effective", width: "8rem", cell: ({ d }) => showDate(dates.get(d.code)) },
      ]}
    />
  );
}

/** A folder: its own documents, then a register for each folder inside it. */
function FolderView({ folder, path, docs, controller }: { folder: TreeFolder; path: string[]; docs: SeenDocument[]; controller: boolean }) {
  const dates = new Map(docs.map((d) => [d.code, d.effectiveDate]));
  const rows = rowsOf(folder);
  const under = folder.key.startsWith("kind:") ? null : folder.key;
  return (
    <>
      <Section
        title={folder.name}
        count={countOf(folder.count, "document")}
        tools={
          <>
            {controller && folder.ownId ? (
              <>
                <Link href={`/navigator/link?folder=${folder.ownId}`} title="Link a document into this folder" aria-label="Link a document into this folder">
                  <Icon name="link" size={18} />
                </Link>
                <Link href={`/navigator/folder?id=${folder.ownId}`} title="Edit this folder" aria-label="Edit this folder">
                  <Icon name="details" size={18} />
                </Link>
              </>
            ) : null}
            {controller && under ? (
              <Link href={`/navigator/folder?under=${under}`} title="New folder here" aria-label="New folder here">
                <Icon name="plus" size={18} />
              </Link>
            ) : null}
            <Link href={`/navigator/search?folder=${folder.key}`} title="Search this folder" aria-label="Search this folder">
              <Icon name="search" size={18} />
            </Link>
            <RefreshButton />
          </>
        }
      >
        <p className="small muted path">
          <Link href="/navigator">Every document</Link> / {path.join(" / ")}
        </p>
        {rows.length || !folder.folders.length ? <Register rows={rows} dates={dates} /> : null}
      </Section>
      {folder.folders.map((f) => (
        <Section key={f.key} title={<Link href={`/navigator?folder=${f.key}`}>{f.name}</Link>} count={countOf(f.count, "document")}>
          <Register rows={rowsOf(f)} dates={dates} />
          {f.folders.length ? (
            <ul className="plain-list">
              {f.folders.map((c) => (
                <li key={c.key}>
                  <Icon name="folder" />
                  <Link href={`/navigator?folder=${c.key}`}>{c.name}</Link>
                  <span className="at">{c.count}</span>
                </li>
              ))}
            </ul>
          ) : null}
        </Section>
      ))}
    </>
  );
}
