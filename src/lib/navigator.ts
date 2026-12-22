import { AegisError, audit, requireReason } from "./audit.ts";
import { canSeeIssue, codeWithVersion, getDocument, STATUS_LABELS, type DocType, type DocumentRow, type IssueStatus } from "./documents.ts";
import { tx, type Db } from "./store/db.ts";
import { ROLES } from "./store/schema.ts";
import { nowIso } from "./time.ts";
import { actorOf, assertCan, can, ROLE_LABELS, type Role, type User } from "./users.ts";

/**
 * The Navigator (NV-01 to NV-04): the folder tree every person browses the controlled documents by. The tree is made
 * from the register each time it is shown, so it can never disagree with it: department, then kind of document, then
 * the document with its forms and appendices. Document Control adds folders of its own beside them and links documents
 * into them; a document is stored once and never copied or moved.
 *
 * What a person sees is decided by canSeeIssue (DC-09) and by nothing here: a folder can hide itself, it can never
 * show a document its reader may not open.
 */
export type SeenDocument = {
  id: number;
  code: string;
  shownCode: string;
  title: string;
  type: DocType;
  department: string;
  parentId: number | null;
  seq: number;
  processOwner: string;
  issueId: number;
  issueNo: number;
  status: IssueStatus;
  statusLabel: string;
  effectiveDate: string | null;
  /** The PDF that opens: the Effective copy where there is one, otherwise the issue's own file (DC-19). */
  fileHash: string | null;
};

export type TreeDocument = { key: string; code: string; shownCode: string; title: string; type: DocType; status: IssueStatus; statusLabel: string; issueId: number; hasFile: boolean; linkedIn: number | null; docs: TreeDocument[] };
export type TreeFolder = { key: string; name: string; ownId: number | null; limited: boolean; folders: TreeFolder[]; docs: TreeDocument[]; /** Documents under it, each once, forms and appendices included. */ count: number };

type Joined = DocumentRow & { issue_id: number; issue_no: number; status: IssueStatus; author_id: number; effective_date: string | null; file_sha256: string | null; effective_sha256: string | null };

/**
 * Every document this person may open, each with the one issue to show: the Effective issue, or, where there is none
 * yet, the issue in progress for the people who may see it. A cancelled document is not in the Navigator (NV-01); the
 * roles that read every issue still find it in the master list.
 */
export function visibleDocuments(db: Db, user: User): SeenDocument[] {
  const rows = db.prepare(
    `SELECT d.*, i.id AS issue_id, i.issue_no, i.status, i.author_id, i.effective_date, i.file_sha256, i.effective_sha256
     FROM documents d JOIN issues i ON i.document_id = d.id
     WHERE d.cancelled = 0 AND i.status IN ('effective', 'draft', 'in_review', 'approved')
     ORDER BY d.code, CASE i.status WHEN 'effective' THEN 0 ELSE 1 END`,
  ).all() as Joined[];
  const reviewing = new Set((db.prepare("SELECT r.issue_id FROM reviews r WHERE r.reviewer_id = ? AND NOT EXISTS (SELECT 1 FROM review_ends e WHERE e.review_id = r.id AND e.kind = 'replaced')").all(user.id) as { issue_id: number }[]).map((r) => r.issue_id));
  const out: SeenDocument[] = [];
  const done = new Set<number>();
  for (const r of rows) {
    if (done.has(r.id)) continue;
    if (!canSeeIssue(user, { id: r.issue_id, status: r.status, author_id: r.author_id }, reviewing.has(r.issue_id))) continue;
    done.add(r.id);
    out.push({
      id: r.id, code: r.code, shownCode: codeWithVersion(r, r.issue_no), title: r.title, type: r.type, department: r.department, parentId: r.parent_id, seq: r.seq,
      processOwner: r.process_owner, issueId: r.issue_id, issueNo: r.issue_no, status: r.status, statusLabel: STATUS_LABELS[r.status], effectiveDate: r.effective_date,
      fileHash: r.effective_sha256 ?? r.file_sha256,
    });
  }
  return out;
}

export function seenDocument(db: Db, user: User, code: string): SeenDocument | null {
  const key = code.trim().toUpperCase();
  return visibleDocuments(db, user).find((d) => d.code === key) ?? null;
}

/** The folders AEGIS makes inside a department, one for each kind that stands on its own. */
const KIND_FOLDERS: { type: DocType; name: string }[] = [
  { type: "SOP", name: "SOPs" }, { type: "Policy", name: "Policies" }, { type: "Manual", name: "Manuals" }, { type: "Report", name: "Reports" },
];

type FolderRow = { id: number; parent_id: number | null; department: string | null; name: string; removed: number };

export type FolderAccess = { roles: Role[]; jobTitles: string[] };

export function folderAccess(db: Db, folderId: number): FolderAccess {
  const rows = db.prepare("SELECT kind, value FROM nav_folder_access WHERE folder_id = ? ORDER BY value").all(folderId) as { kind: string; value: string }[];
  return { roles: rows.filter((r) => r.kind === "role").map((r) => r.value as Role), jobTitles: rows.filter((r) => r.kind === "job_title").map((r) => r.value) };
}

/** A folder limited to some roles or job titles is seen by them, and always by the roles that read every issue. */
function opensFolder(user: User, access: FolderAccess): boolean {
  if (!access.roles.length && !access.jobTitles.length) return true;
  if (can(user, "readAllIssues")) return true;
  return user.roles.some((r) => access.roles.includes(r)) || access.jobTitles.some((t) => t.toLowerCase() === user.job_title.toLowerCase());
}

const byName = <T extends { name: string }>(a: T, b: T) => a.name.localeCompare(b.name, "en");

/** NV-01: the tree this person sees. Staff see only folders that hold something; the roles that read every issue see them all. */
export function navigatorTree(db: Db, user: User, docs = visibleDocuments(db, user)): TreeFolder[] {
  const counted = (f: Omit<TreeFolder, "count">): TreeFolder => ({ ...f, count: codesIn(f).size });
  const everything = can(user, "readAllIssues");
  const seenIds = new Set(docs.map((d) => d.id));
  const children = new Map<number, SeenDocument[]>();
  for (const d of docs) if (d.parentId !== null) children.set(d.parentId, [...(children.get(d.parentId) ?? []), d]);
  const node = (d: SeenDocument, linkedIn: number | null = null): TreeDocument => ({
    key: `doc:${d.code}`, code: d.code, shownCode: d.shownCode, title: d.title, type: d.type, status: d.status, statusLabel: d.statusLabel, issueId: d.issueId, hasFile: !!d.fileHash, linkedIn,
    // Forms first (F01, F02), then appendices (A1, A2).
    docs: linkedIn !== null ? [] : (children.get(d.id) ?? []).sort((a, b) => b.type.localeCompare(a.type) || a.seq - b.seq).map((c) => node(c)),
  });

  const own = db.prepare("SELECT * FROM nav_folders WHERE removed = 0").all() as FolderRow[];
  const links = db.prepare("SELECT folder_id, document_id FROM nav_links").all() as { folder_id: number; document_id: number }[];
  const byId = new Map(docs.map((d) => [d.id, d]));
  const ownFolder = (f: FolderRow): TreeFolder | null => {
    const access = folderAccess(db, f.id);
    if (!opensFolder(user, access)) return null;
    const folders = own.filter((c) => c.parent_id === f.id).sort(byName).map(ownFolder).filter((c): c is TreeFolder => !!c);
    const linked = links.filter((l) => l.folder_id === f.id).map((l) => byId.get(l.document_id)).filter((d): d is SeenDocument => !!d)
      .sort((a, b) => a.code.localeCompare(b.code)).map((d) => node(d, f.id));
    if (!everything && !folders.length && !linked.length) return null;
    return counted({ key: `own:${f.id}`, name: f.name, ownId: f.id, limited: access.roles.length + access.jobTitles.length > 0, folders, docs: linked });
  };
  const ownIn = (department: string | null) => own.filter((f) => f.department === department && f.parent_id === null).sort(byName).map(ownFolder).filter((c): c is TreeFolder => !!c);

  const typeOf = new Map((db.prepare("SELECT id, type FROM documents").all() as { id: number; type: DocType }[]).map((r) => [r.id, r.type]));
  const top: TreeFolder[] = [];
  for (const dept of (db.prepare("SELECT code, name FROM departments").all() as { code: string; name: string }[]).sort(byName)) {
    const here = docs.filter((d) => d.department === dept.code);
    const kinds = KIND_FOLDERS.map((k): TreeFolder => {
      // A form or an appendix whose own document this person cannot open yet still has a place: the folder of that kind.
      const alone = here.filter((d) => d.parentId !== null && !seenIds.has(d.parentId) && typeOf.get(d.parentId) === k.type);
      return counted({
        key: `kind:${dept.code}:${k.type}`, name: k.name, ownId: null, limited: false, folders: [],
        docs: [...here.filter((d) => d.type === k.type), ...alone].sort((a, b) => a.code.localeCompare(b.code)).map((d) => node(d)),
      });
    }).filter((k) => k.docs.length);
    const extra = ownIn(dept.code);
    if (kinds.length || extra.length || everything) top.push(counted({ key: `dept:${dept.code}`, name: dept.name, ownId: null, limited: false, folders: [...kinds, ...extra], docs: [] }));
  }
  return [...top, ...ownIn(null)];
}

/** A folder by its key, with the names and keys of the folders above it. Null when this person's tree does not hold it. */
export function findFolder(tree: TreeFolder[], key: string): { folder: TreeFolder; path: string[]; keys: string[] } | null {
  for (const folder of tree) {
    if (folder.key === key) return { folder, path: [folder.name], keys: [folder.key] };
    const deeper = findFolder(folder.folders, key);
    if (deeper) return { folder: deeper.folder, path: [folder.name, ...deeper.path], keys: [folder.key, ...deeper.keys] };
  }
  return null;
}

/** Every document under a folder, by code, forms and appendices included: the "search in this folder" of NV-06. */
export function codesIn(folder: Pick<TreeFolder, "docs" | "folders">): Set<string> {
  const out = new Set<string>();
  const walk = (list: TreeDocument[]) => {
    for (const d of list) {
      out.add(d.code);
      walk(d.docs);
    }
  };
  const go = (f: Pick<TreeFolder, "docs" | "folders">) => {
    walk(f.docs);
    f.folders.forEach(go);
  };
  go(folder);
  return out;
}

// ── NV-02: Document Control's own folders ──

function folderRow(db: Db, id: number): FolderRow {
  const row = db.prepare("SELECT * FROM nav_folders WHERE id = ? AND removed = 0").get(id) as FolderRow | undefined;
  if (!row) throw new AegisError("That folder is not there any more.");
  return row;
}

/** The full name of one of Document Control's folders, for the audit trail: Quality Assurance / Forms in daily use. */
export function folderPath(db: Db, id: number): string {
  const row = db.prepare("SELECT * FROM nav_folders WHERE id = ?").get(id) as FolderRow | undefined;
  if (!row) return "Unknown folder";
  if (row.parent_id) return `${folderPath(db, row.parent_id)} / ${row.name}`;
  if (!row.department) return row.name;
  return `${(db.prepare("SELECT name FROM departments WHERE code = ?").get(row.department) as { name: string }).name} / ${row.name}`;
}

function checkName(name: string): string {
  const text = name.replace(/\s+/g, " ").trim();
  if (text.length < 2) throw new AegisError("Please give the folder a name.");
  if (text.length > 80) throw new AegisError("A folder name is at most 80 characters.");
  return text;
}

function checkAccess(access: FolderAccess): FolderAccess {
  const roles = [...new Set(access.roles)].sort();
  if (roles.some((r) => !ROLES.includes(r))) throw new AegisError("Unknown role.");
  return { roles, jobTitles: [...new Set(access.jobTitles.map((t) => t.trim()).filter(Boolean))].sort() };
}

export function accessText(a: FolderAccess): string {
  const who = [...a.roles.map((r) => ROLE_LABELS[r]), ...a.jobTitles];
  return who.length ? who.join(", ") : "Everyone";
}

function sameNameBeside(db: Db, name: string, parentId: number | null, department: string | null, exceptId = 0) {
  if (db.prepare("SELECT 1 FROM nav_folders WHERE removed = 0 AND id <> ? AND parent_id IS ? AND department IS ? AND name = ? COLLATE NOCASE").get(exceptId, parentId, department, name)) {
    throw new AegisError("There is already a folder with that name here.");
  }
  if (department && parentId === null && KIND_FOLDERS.some((k) => k.name.toLowerCase() === name.toLowerCase())) {
    throw new AegisError("AEGIS already makes a folder with that name here.");
  }
}

function writeAccess(db: Db, folderId: number, access: FolderAccess) {
  db.prepare("DELETE FROM nav_folder_access WHERE folder_id = ?").run(folderId);
  const put = db.prepare("INSERT INTO nav_folder_access (folder_id, kind, value) VALUES (?, ?, ?)");
  for (const r of access.roles) put.run(folderId, "role", r);
  for (const t of access.jobTitles) put.run(folderId, "job_title", t);
}

/** `under` is a department (dept:QA), one of Document Control's folders (own:7), or "" for the top of the tree. */
export function createFolder(db: Db, controller: User, under: string, name: string, access: FolderAccess, reason: string): number {
  assertCan(controller, "manageDocuments");
  const why = requireReason(reason);
  const clean = checkName(name);
  const who = checkAccess(access);
  let parentId: number | null = null;
  let department: string | null = null;
  const own = /^own:(\d+)$/.exec(under);
  const dept = /^dept:([A-Z]{2})$/.exec(under);
  if (own) parentId = folderRow(db, Number(own[1])).id;
  else if (dept && db.prepare("SELECT 1 FROM departments WHERE code = ?").get(dept[1])) department = dept[1];
  else if (under) throw new AegisError("A folder goes under a department, under another of your folders, or at the top.");
  sameNameBeside(db, clean, parentId, department);
  return tx(db, () => {
    const at = nowIso();
    const id = Number(db.prepare("INSERT INTO nav_folders (parent_id, department, name, created_at) VALUES (?, ?, ?, ?)").run(parentId, department, clean, at).lastInsertRowid);
    writeAccess(db, id, who);
    const path = folderPath(db, id);
    audit(db, actorOf(controller), { action: "Folder added", entity: "folder", ref: path, summary: `Folder ${path} added to the Navigator.`, after: { name: clean, seenBy: accessText(who) }, reason: why }, at);
    return id;
  });
}

export function editFolder(db: Db, controller: User, id: number, name: string, access: FolderAccess, reason: string) {
  assertCan(controller, "manageDocuments");
  const why = requireReason(reason);
  const row = folderRow(db, id);
  const clean = checkName(name);
  const who = checkAccess(access);
  const before = { name: row.name, seenBy: accessText(checkAccess(folderAccess(db, id))) };
  const after = { name: clean, seenBy: accessText(who) };
  if (before.name === after.name && before.seenBy === after.seenBy) throw new AegisError("Nothing is different, so nothing was changed.");
  sameNameBeside(db, clean, row.parent_id, row.department, id);
  const path = folderPath(db, id);
  tx(db, () => {
    db.prepare("UPDATE nav_folders SET name = ? WHERE id = ?").run(clean, id);
    writeAccess(db, id, who);
    audit(db, actorOf(controller), { action: "Folder changed", entity: "folder", ref: path, summary: `Folder ${path} changed.`, before, after, reason: why });
  });
}

/** An empty folder is taken out of the tree; its record stays. The documents linked into it are never touched. */
export function removeFolder(db: Db, controller: User, id: number, reason: string) {
  assertCan(controller, "manageDocuments");
  const why = requireReason(reason);
  folderRow(db, id);
  if (db.prepare("SELECT 1 FROM nav_folders WHERE parent_id = ? AND removed = 0").get(id)) throw new AegisError("This folder still holds folders. Remove them first.");
  if (db.prepare("SELECT 1 FROM nav_links l JOIN documents d ON d.id = l.document_id WHERE l.folder_id = ? AND d.cancelled = 0").get(id)) throw new AegisError("This folder still holds links to documents. Remove the links first.");
  const path = folderPath(db, id);
  tx(db, () => {
    db.prepare("UPDATE nav_folders SET removed = 1 WHERE id = ?").run(id);
    db.prepare("DELETE FROM nav_quick_links WHERE target = ?").run(`own:${id}`);
    audit(db, actorOf(controller), { action: "Folder removed", entity: "folder", ref: path, summary: `Folder ${path} removed from the Navigator. No document was touched.`, reason: why });
  });
}

export function linkDocument(db: Db, controller: User, folderId: number, code: string) {
  assertCan(controller, "manageDocuments");
  folderRow(db, folderId);
  const doc = getDocument(db, code);
  if (!doc) throw new AegisError("No document has that code.");
  if (doc.cancelled) throw new AegisError("This document is cancelled. Its code is retired.");
  if (db.prepare("SELECT 1 FROM nav_links WHERE folder_id = ? AND document_id = ?").get(folderId, doc.id)) throw new AegisError(`${doc.code} is already in this folder.`);
  const path = folderPath(db, folderId);
  tx(db, () => {
    db.prepare("INSERT INTO nav_links (folder_id, document_id, added_at) VALUES (?, ?, ?)").run(folderId, doc.id, nowIso());
    audit(db, actorOf(controller), { action: "Document linked to a folder", entity: "folder", ref: path, summary: `${doc.code} ${doc.title} linked into ${path}.`, after: { document: doc.code } });
  });
}

export function unlinkDocument(db: Db, controller: User, folderId: number, code: string) {
  assertCan(controller, "manageDocuments");
  folderRow(db, folderId);
  const doc = getDocument(db, code);
  if (!doc || !db.prepare("SELECT 1 FROM nav_links WHERE folder_id = ? AND document_id = ?").get(folderId, doc.id)) throw new AegisError("That document is not linked into this folder.");
  const path = folderPath(db, folderId);
  tx(db, () => {
    db.prepare("DELETE FROM nav_links WHERE folder_id = ? AND document_id = ?").run(folderId, doc.id);
    audit(db, actorOf(controller), { action: "Document link removed", entity: "folder", ref: path, summary: `The link to ${doc.code} was taken out of ${path}. The document itself is unchanged.`, before: { document: doc.code } });
  });
}

// ── NV-04: a person's own shortcuts. They are not records, so they are not in the audit trail; a preset is. ──

export const KEEP_RECENT = 20;

export type QuickLink = { key: string; name: string; path: string; preset: boolean };

/** The person's own quick links and the presets Document Control set for everyone, only to folders this person sees. */
export function quickLinks(db: Db, user: User, tree: TreeFolder[]): QuickLink[] {
  const rows = db.prepare("SELECT user_id, target FROM nav_quick_links WHERE user_id = ? OR user_id IS NULL ORDER BY user_id IS NOT NULL, id").all(user.id) as { user_id: number | null; target: string }[];
  const out: QuickLink[] = [];
  for (const r of rows) {
    const found = findFolder(tree, r.target);
    if (!found || out.some((q) => q.key === r.target)) continue;
    out.push({ key: r.target, name: r.target.startsWith("kind:") ? found.path.join(" ") : found.folder.name, path: found.path.join(" / "), preset: r.user_id === null });
  }
  return out;
}

/** Returns the folder's path, as the person reads it. */
export function addQuickLink(db: Db, user: User, key: string): string {
  const found = findFolder(navigatorTree(db, user), key);
  if (!found) throw new AegisError("That folder is not in your Navigator.");
  db.prepare("INSERT OR IGNORE INTO nav_quick_links (user_id, target, added_at) VALUES (?, ?, ?)").run(user.id, key, nowIso());
  return found.path.join(" / ");
}

export function removeQuickLink(db: Db, user: User, key: string) {
  db.prepare("DELETE FROM nav_quick_links WHERE user_id = ? AND target = ?").run(user.id, key);
}

/** A quick link for everyone who can see the folder. Document Control sets it; nobody can take it out of their own list. */
export function setPreset(db: Db, controller: User, key: string, on: boolean) {
  assertCan(controller, "manageDocuments");
  const found = findFolder(navigatorTree(db, controller), key);
  if (!found) throw new AegisError("That folder is not in the Navigator.");
  const path = found.path.join(" / ");
  if (!!db.prepare("SELECT 1 FROM nav_quick_links WHERE user_id IS NULL AND target = ?").get(key) === on) return;
  tx(db, () => {
    if (on) db.prepare("INSERT INTO nav_quick_links (user_id, target, added_at) VALUES (NULL, ?, ?)").run(key, nowIso());
    else db.prepare("DELETE FROM nav_quick_links WHERE user_id IS NULL AND target = ?").run(key);
    audit(db, actorOf(controller), { action: on ? "Quick link set for everyone" : "Quick link for everyone removed", entity: "folder", ref: path, summary: `${path} is ${on ? "now" : "no longer"} a quick link for everyone who can see it.` });
  });
}

export type Shortcut = { code: string; shownCode: string; title: string; at: string };

function shortcuts(rows: { document_id: number; at: string }[], docs: SeenDocument[]): Shortcut[] {
  const byId = new Map(docs.map((d) => [d.id, d]));
  return rows.flatMap((r) => {
    const d = byId.get(r.document_id);
    return d ? [{ code: d.code, shownCode: d.shownCode, title: d.title, at: r.at }] : [];
  });
}

export function favourites(db: Db, user: User, docs = visibleDocuments(db, user)): Shortcut[] {
  return shortcuts(db.prepare("SELECT document_id, added_at AS at FROM nav_favourites WHERE user_id = ? ORDER BY added_at, document_id").all(user.id) as { document_id: number; at: string }[], docs);
}

export function setFavourite(db: Db, user: User, code: string, on: boolean) {
  const doc = seenDocument(db, user, code);
  if (!doc) throw new AegisError("That document is not in your Navigator.");
  if (on) db.prepare("INSERT OR IGNORE INTO nav_favourites (user_id, document_id, added_at) VALUES (?, ?, ?)").run(user.id, doc.id, nowIso());
  else db.prepare("DELETE FROM nav_favourites WHERE user_id = ? AND document_id = ?").run(user.id, doc.id);
}

export function recentlyViewed(db: Db, user: User, docs = visibleDocuments(db, user)): Shortcut[] {
  return shortcuts(db.prepare("SELECT document_id, viewed_at AS at FROM nav_recent WHERE user_id = ? ORDER BY viewed_at DESC, rowid DESC").all(user.id) as { document_id: number; at: string }[], docs);
}

export function noteViewed(db: Db, user: Pick<User, "id">, documentId: number, at = nowIso()) {
  db.prepare("INSERT INTO nav_recent (user_id, document_id, viewed_at) VALUES (?, ?, ?) ON CONFLICT(user_id, document_id) DO UPDATE SET viewed_at = excluded.viewed_at").run(user.id, documentId, at);
  db.prepare("DELETE FROM nav_recent WHERE user_id = ? AND document_id NOT IN (SELECT document_id FROM nav_recent WHERE user_id = ? ORDER BY viewed_at DESC LIMIT ?)").run(user.id, user.id, KEEP_RECENT);
}

/** Empties the list on the screen only. Every opening of a document stays in the audit trail (DC-11). */
export function clearRecent(db: Db, user: User) {
  db.prepare("DELETE FROM nav_recent WHERE user_id = ?").run(user.id);
}

// ── Batch upload: several draft files at once, each matched to its document by the code in its name (NV-02) ──

/** The open Draft a file belongs to: the one whose code the file name carries. Null when none, or more than one, fits. */
export function draftForFile(db: Db, fileName: string): { issueId: number; code: string; issueNo: number } | null {
  const name = ` ${fileName.toUpperCase().replace(/\.[A-Z0-9]+$/, "").replace(/[^A-Z0-9-]+/g, " ")} `;
  const rows = db.prepare(
    "SELECT d.code, i.id AS issueId, i.issue_no AS issueNo FROM issues i JOIN documents d ON d.id = i.document_id WHERE i.status = 'draft' AND d.cancelled = 0",
  ).all() as { code: string; issueId: number; issueNo: number }[];
  const hits = rows.filter((r) => name.includes(` ${r.code} `));
  return hits.length === 1 ? hits[0] : null;
}
