import Link from "next/link";
import { canGiveFeedback } from "@/lib/feedback";
import { favourites, findFolder, navigatorTree, quickLinks, recentlyViewed, visibleDocuments, type SeenDocument, type Shortcut, type TreeDocument, type TreeFolder } from "@/lib/navigator";
import { departments } from "@/lib/settings";
import { showDate } from "@/lib/time";
import { can } from "@/lib/users";
import { countOf } from "@/lib/words";
import { db, requireUser } from "@/server/context";
import { RefreshButton } from "@/ui/refresh";
import { Icon } from "@/ui/icons";
import { Section } from "@/ui/bar";
import { Table, Tag } from "@/ui/ui";
import { DocumentViewer } from "@/ui/viewer";

export async function generateMetadata({ searchParams }: { searchParams: Promise<{ doc?: string }> }) {
  const { doc } = await searchParams;
  return { title: typeof doc === "string" && doc ? doc.toUpperCase() : "Document Navigator" };
}

/** NV-01, NV-03: the right side of the Navigator: a document, the contents of a folder, or the person's own shortcuts. */
export default async function Navigator({ searchParams }: { searchParams: Promise<{ doc?: string; folder?: string }> }) {
  const user = await requireUser();
  const store = db();
  const { doc, folder } = await searchParams;
  const docs = visibleDocuments(store, user);
  const deptOf = new Map(departments(store).map((d) => [d.code, d.name]));

  if (typeof doc === "string" && doc) {
    const d = docs.find((x) => x.code === doc.trim().toUpperCase());
    if (!d) return <Nothing title="Not in your Navigator" text="No document you may open has that code. It may have been withdrawn, or it is not Effective yet." />;
    return (
      <DocumentViewer
        key={d.issueId}
        code={d.code}
        title={`${d.shownCode} ${d.title}`}
        issueId={d.issueId}
        hasFile={!!d.fileHash}
        favourite={favourites(store, user, docs).some((f) => f.code === d.code)}
        feedback={canGiveFeedback(user)}
      >
        <p className="small muted" style={{ margin: 0 }}>
          {d.type} · {deptOf.get(d.department) ?? d.department} · Issue {String(d.issueNo).padStart(2, "0")} · {d.statusLabel}
          {d.effectiveDate ? ` ${d.status === "effective" ? "from" : "on"} ${showDate(d.effectiveDate)}` : ""} · Process owner: {d.processOwner}
        </p>
      </DocumentViewer>
    );
  }

  const tree = navigatorTree(store, user, docs);
  if (typeof folder === "string" && folder) {
    const found = findFolder(tree, folder);
    if (!found) return <Nothing title="Not in your Navigator" text="That folder is not there any more, or it holds nothing you may open." />;
    return <FolderView folder={found.folder} path={found.path} docs={docs} controller={can(user, "manageDocuments")} />;
  }

  const quick = quickLinks(store, user, tree);
  return (
    <>
      <div className="two-up">
        <Section title="Quick Links" count={quick.length}>
          {quick.length ? (
            <ul className="plain-list">
              {quick.map((q) => (
                <li key={q.key}>
                  <Icon name="folder" />
                  <Link href={`/navigator?folder=${q.key}`}>{q.path}</Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="small muted">None yet. On any folder in the sidebar, open its menu (the small arrow, or the right mouse button) and choose Add to Quick Links.</p>
          )}
        </Section>
        <Section title="Favourites" count={favourites(store, user, docs).length}>
          <Shortcuts list={favourites(store, user, docs)} empty="None yet. Open a document and press the star." />
        </Section>
      </div>
      <Section title="Recently Viewed Documents" count={recentlyViewed(store, user, docs).length} tools={<RefreshButton />}>
        <Shortcuts list={recentlyViewed(store, user, docs)} empty="The documents you open are listed here." />
      </Section>
    </>
  );
}

function Shortcuts({ list, empty }: { list: Shortcut[]; empty: string }) {
  if (!list.length) return <p className="small muted">{empty}</p>;
  return (
    <ul className="plain-list">
      {list.map((s) => (
        <li key={s.code}>
          <span className="id">{s.shownCode}</span>
          <Link href={`/navigator?doc=${s.code}`}>{s.title}</Link>
        </li>
      ))}
    </ul>
  );
}

function Nothing({ title, text }: { title: string; text: string }) {
  return (
    <Section title={title}>
      <p>{text}</p>
      <p>
        <Link href="/navigator/search">Search the documents</Link>
      </p>
    </Section>
  );
}

function FolderView({ folder, path, docs, controller }: { folder: TreeFolder; path: string[]; docs: SeenDocument[]; controller: boolean }) {
  const byCode = new Map(docs.map((d) => [d.code, d]));
  // A document is followed by its own forms and appendices, as in the tree.
  const rows = folder.docs.flatMap((d): { d: TreeDocument; under: boolean }[] => [{ d, under: false }, ...d.docs.map((c) => ({ d: c, under: true }))]);
  const under = folder.key.startsWith("kind:") ? null : folder.key;
  return (
    <Section
      title={folder.name}
      count={countOf(rows.length, "document")}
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
      <p className="small muted">{path.join(" / ")}</p>
      {folder.folders.length ? (
        <ul className="plain-list" style={{ marginBottom: 14 }}>
          {folder.folders.map((f) => (
            <li key={f.key}>
              <Icon name="folder" />
              <Link href={`/navigator?folder=${f.key}`}>{f.name}</Link>
              <span className="small muted">{f.docs.length + f.folders.length}</span>
            </li>
          ))}
        </ul>
      ) : null}
      {rows.length || !folder.folders.length ? (
        <Table
          rows={rows}
          keyOf={(r) => r.d.code}
          empty="This folder is empty."
          columns={[
            { label: "Code", width: "11rem", cell: ({ d, under: u }) => <Link className="id" style={u ? { paddingLeft: 14 } : undefined} href={`/navigator?doc=${d.code}`}>{d.shownCode}</Link> },
            { label: "Title", cell: ({ d }) => d.title },
            { label: "Kind", width: "7rem", cell: ({ d }) => d.type },
            { label: "Status", width: "8.5rem", cell: ({ d }) => <Tag kind={d.status}>{d.statusLabel}</Tag> },
            { label: "Effective", width: "8rem", cell: ({ d }) => showDate(byCode.get(d.code)?.effectiveDate) },
          ]}
        />
      ) : null}
    </Section>
  );
}
