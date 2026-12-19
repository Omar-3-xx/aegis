import Link from "next/link";
import { redirect } from "next/navigation";
import { recentChanges } from "@/lib/changes";
import { canGiveFeedback } from "@/lib/feedback";
import { favourites, findFolder, navigatorTree, quickLinks, recentlyViewed, visibleDocuments, type SeenDocument, type Shortcut, type TreeDocument, type TreeFolder } from "@/lib/navigator";
import { runReport } from "@/lib/reports";
import { departments } from "@/lib/settings";
import { cairoDay, showDate } from "@/lib/time";
import { todoFor, waitingCount } from "@/lib/todo";
import { can } from "@/lib/users";
import { countOf } from "@/lib/words";
import { db, requireUser } from "@/server/context";
import { RefreshButton } from "@/ui/refresh";
import { Icon } from "@/ui/icons";
import { Section, TitleBlock } from "@/ui/bar";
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
  // The Navigator's home is Document Control's. Everyone else opens a document on its own page, and the Navigator's
  // home is Documents; a folder still opens, as an AEGIS screen (the ease-of-use audit of 19 December 2026).
  if (!can(user, "manageDocuments")) {
    if (typeof doc === "string" && doc.trim()) redirect(`/documents/${encodeURIComponent(doc.trim().toUpperCase())}`);
    if (typeof folder !== "string" || !folder) redirect("/documents");
  }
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
        <TitleBlock
          cells={[
            ["Kind", d.type],
            ["Department", deptOf.get(d.department) ?? d.department],
            ["Issue", String(d.issueNo).padStart(2, "0")],
            ["Status", <Tag key="s" kind={d.status}>{d.statusLabel}</Tag>],
            [d.status === "approved" ? "Takes effect" : "Effective from", d.effectiveDate ? showDate(d.effectiveDate) : "Not yet"],
            ["Process owner", d.processOwner],
          ]}
        />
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
  const starred = favourites(store, user, docs);
  const recent = recentlyViewed(store, user, docs);
  const changes = recentChanges(store, user, 30);
  const todo = todoFor(store, user);
  const waiting = waitingCount(todo);
  const mine = todo.filter((t) => t.group === "incoming");
  const today = cairoDay();
  const seesOpen = can(user, "readOpenIssues"); // AC-07: never the Inspector
  const effective = docs.filter((d) => d.status === "effective").length;
  return (
    <>
      <nav className="block nums" aria-label="At a glance">
        <Link href="/navigator/search">
          <span className="lbl">Effective documents</span>
          <b>{effective}</b>
        </Link>
        {seesOpen ? (
          <Link href="/navigator/reports/in-progress">
            <span className="lbl">Issues in progress</span>
            <b>{runReport(store, user, "in-progress")?.rows.length ?? 0}</b>
          </Link>
        ) : null}
        <Link href="/navigator/changes">
          <span className="lbl">Changed in 30 days</span>
          <b>{changes.length}</b>
        </Link>
        <Link href="/navigator/to-do" className={waiting ? "due" : undefined}>
          <span className="lbl">Waiting for you</span>
          <b>{waiting}</b>
        </Link>
      </nav>
      <div className="two-up">
        <div>
          <Section quiet title="Waiting for You" count={mine.length} tools={<RefreshButton />}>
            {mine.length ? (
              <ul className="plain-list">
                {mine.slice(0, 5).map((t) => (
                  <li key={t.key}>
                    {t.href ? (
                      <Link href={t.href}>
                        {t.title}
                        <small>{t.detail}</small>
                      </Link>
                    ) : (
                      <span style={{ flex: 1 }}>{t.title}</span>
                    )}
                    {t.due ? t.due < today ? <Tag kind="overdue">{showDate(t.due)}</Tag> : <span className="at">Due {showDate(t.due)}</span> : null}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="small muted">Nothing waits for you.</p>
            )}
          </Section>
          <Section quiet title="Recently Viewed" count={recent.length}>
            <Shortcuts list={recent.slice(0, 6)} empty="The documents you open are listed here." />
          </Section>
        </div>
        <div>
          <Section quiet title="Latest Changes" count={changes.length}>
            {changes.length ? (
              <ul className="plain-list">
                {changes.slice(0, 5).map((c) => (
                  <li key={c.key}>
                    <span className="id">{c.shownCode}</span>
                    {c.opens ? <Link href={c.kind === "withdrawn" || c.kind === "coming" ? `/navigator/document/${c.code}` : `/navigator?doc=${c.code}`}>{c.title}</Link> : <span style={{ flex: 1 }}>{c.title}</span>}
                    <span className="at">{showDate(c.on)}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="small muted">No controlled document changed in the last 30 days.</p>
            )}
          </Section>
          <Section quiet title="Favourites" count={starred.length}>
            <Shortcuts list={starred} empty="None yet. Open a document and press the star." />
          </Section>
          <Section quiet title="Quick Links" count={quick.length}>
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
              <p className="small muted">None yet. Point at a folder in the sidebar, open its menu and choose Add to Quick Links.</p>
            )}
          </Section>
        </div>
      </div>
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
        { label: "Code", width: "11rem", cell: ({ d, under }) => <Link className="id" style={under ? { paddingLeft: 14 } : undefined} href={`/navigator?doc=${d.code}`}>{d.shownCode}</Link> },
        { label: "Title", cell: ({ d }) => <Link className="plain" href={`/navigator?doc=${d.code}`}>{d.title}</Link> },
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
        {path.length > 1 ? <p className="small muted path">{path.join(" / ")}</p> : null}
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
