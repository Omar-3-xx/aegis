import { AegisError } from "./audit.ts";
import { myDocuments, type DocType } from "./documents.ts";
import { readFile } from "./files.ts";
import { codesIn, favourites, findFolder, navigatorTree, visibleDocuments, type SeenDocument } from "./navigator.ts";
import type { Db } from "./store/db.ts";
import { DOC_TYPES } from "./store/schema.ts";
import { nowIso } from "./time.ts";
import type { User } from "./users.ts";

/**
 * NV-06: the search, by code, title and the words inside the PDF. It looks only through the documents this person may
 * open (visibleDocuments), so a result can never show a draft, an obsolete issue or a text its reader has no right to.
 * A file AEGIS cannot read the words of (a scan) is counted and said on the screen, never silently left out (R-31).
 */
export const PAGE_SIZES = [10, 25, 50] as const;
export const SORTS = { best: "Best match", code: "Code", title: "Title", newest: "Newest first" } as const;

export type SearchQuery = {
  /** Words that may be anywhere: in the code, the title or the text. */
  q: string;
  /** Words that must be in that place. Everything filled in must match. */
  code: string;
  title: string;
  content: string;
  /** The words of q and of content are one exact phrase. */
  phrase: boolean;
  kinds: DocType[];
  department: string;
  folder: string;
  mine: boolean;
  favourites: boolean;
  sort: keyof typeof SORTS;
  page: number;
  size: number;
};

/** Reads a search from an address (or a saved search), keeping only values AEGIS knows. */
export function parseQuery(p: URLSearchParams): SearchQuery {
  const words = (name: string) => (p.get(name) ?? "").replace(/\s+/g, " ").slice(0, 200).trim();
  const size = Number(p.get("size"));
  const sort = p.get("sort") ?? "best";
  return {
    q: words("q"), code: words("code"), title: words("title"), content: words("content"),
    phrase: p.get("match") === "phrase",
    kinds: p.getAll("kind").filter((k): k is DocType => (DOC_TYPES as readonly string[]).includes(k)),
    department: /^[A-Z]{2}$/.test(p.get("dept") ?? "") ? p.get("dept")! : "",
    folder: (p.get("folder") ?? "").slice(0, 40),
    mine: p.get("mine") === "1",
    favourites: p.get("fav") === "1",
    sort: sort in SORTS ? (sort as keyof typeof SORTS) : "best",
    page: Math.max(1, Math.floor(Number(p.get("page")) || 1)),
    size: (PAGE_SIZES as readonly number[]).includes(size) ? size : 10,
  };
}

export function queryString(s: SearchQuery, over: Partial<SearchQuery> = {}): string {
  const q = { ...s, ...over };
  const p = new URLSearchParams();
  for (const f of ["q", "code", "title", "content"] as const) if (q[f]) p.set(f, q[f]);
  if (q.phrase) p.set("match", "phrase");
  for (const k of q.kinds) p.append("kind", k);
  if (q.department) p.set("dept", q.department);
  if (q.folder) p.set("folder", q.folder);
  if (q.mine) p.set("mine", "1");
  if (q.favourites) p.set("fav", "1");
  if (q.sort !== "best") p.set("sort", q.sort);
  if (q.page > 1) p.set("page", String(q.page));
  if (q.size !== 10) p.set("size", String(q.size));
  return p.toString();
}

const ALEF = /[أإآٱ]/;
/** Lower case, and one form of each Arabic letter people type in several. One character stays one character, so a place in the folded text is the same place in the text. */
function fold(text: string): string {
  let out = "";
  for (const ch of text) {
    const low = ch.toLowerCase();
    out += ALEF.test(ch) ? "ا" : ch === "ى" ? "ي" : ch === "ة" ? "ه" : low.length === ch.length ? low : ch;
  }
  return out;
}

/** The text as it is kept for the search: one line, compatibility forms (ligatures, Arabic presentation forms) made plain. */
export function cleanText(text: string): string {
  return text.normalize("NFKC").replace(/[\u0000-\u001f \s]+/g, " ").trim().slice(0, 2_000_000);
}

export type Hit = SeenDocument & { departmentName: string; score: number; foundIn: ("code" | "title" | "content")[]; snippet: { before: string; match: string; after: string } | null };
export type SearchResult = {
  total: number;
  page: number;
  pages: number;
  hits: Hit[];
  kinds: { value: DocType; n: number }[];
  departments: { value: string; name: string; n: number }[];
  /** Files in this person's Navigator whose words are not in the search: not read yet, or with no words to read. */
  unread: number;
  noText: number;
};

function countIn(text: string, word: string, most = 10): number {
  let n = 0;
  for (let at = text.indexOf(word); at >= 0 && n < most; at = text.indexOf(word, at + word.length)) n += 1;
  return n;
}

export function searchDocuments(db: Db, user: User, s: SearchQuery): SearchResult {
  const docs = visibleDocuments(db, user);
  const texts = new Map((db.prepare("SELECT sha256, content FROM file_texts").all() as { sha256: string; content: string }[]).map((r) => [r.sha256, r.content]));
  const names = new Map((db.prepare("SELECT code, name FROM departments").all() as { code: string; name: string }[]).map((r) => [r.code, r.name]));
  const withFile = docs.filter((d) => d.fileHash);
  const unread = withFile.filter((d) => !texts.has(d.fileHash!)).length;
  const noText = withFile.filter((d) => texts.get(d.fileHash!) === "").length;

  const split = (text: string, phrase = false) => {
    const plain = fold(text.normalize("NFKC").replace(/\s+/g, " ").trim());
    return plain ? (phrase ? [plain] : plain.split(" ")) : [];
  };
  const any = split(s.q, s.phrase);
  const inCode = split(s.code);
  const inTitle = split(s.title);
  const inText = split(s.content, s.phrase);
  const mine = s.mine ? new Set(myDocuments(db, user).map((d) => d.code)) : null;
  const fav = s.favourites ? new Set(favourites(db, user, docs).map((d) => d.code)) : null;
  const folder = s.folder ? findFolder(navigatorTree(db, user, docs), s.folder) : null;
  const inside = s.folder ? (folder ? codesIn(folder.folder) : new Set<string>()) : null;

  const found: Hit[] = [];
  for (const d of docs) {
    if ((mine && !mine.has(d.code)) || (fav && !fav.has(d.code)) || (inside && !inside.has(d.code))) continue;
    const code = fold(`${d.code} ${d.shownCode}`);
    const title = fold(d.title);
    const original = d.fileHash ? (texts.get(d.fileHash) ?? "") : "";
    const content = fold(original);
    // Every word must be found: one in the title and one in the text is a match.
    if (!any.every((w) => code.includes(w) || title.includes(w) || content.includes(w))) continue;
    if (!inCode.every((w) => code.includes(w)) || !inTitle.every((w) => title.includes(w)) || !inText.every((w) => content.includes(w))) continue;
    const foundIn: Hit["foundIn"] = [];
    let score = 0;
    const where = (place: "code" | "title" | "content", points: number) => {
      if (!points) return;
      score += points;
      if (!foundIn.includes(place)) foundIn.push(place);
    };
    for (const w of [...any, ...inCode]) where("code", fold(d.code) === w ? 200 : code.includes(w) ? 60 : 0);
    for (const w of [...any, ...inTitle]) where("title", title.includes(w) ? 25 : 0);
    for (const w of [...any, ...inText]) where("content", countIn(content, w));
    let snippet: Hit["snippet"] = null;
    const first = [...inText, ...any].map((w) => ({ w, at: content.indexOf(w) })).filter((x) => x.at >= 0).sort((a, b) => a.at - b.at)[0];
    if (first) {
      const from = Math.max(0, first.at - 70);
      const to = first.at + first.w.length;
      snippet = {
        before: `${from > 0 ? "…" : ""}${original.slice(from, first.at).replace(/^\S*\s/, (cut) => (from > 0 ? "" : cut))}`,
        match: original.slice(first.at, to),
        after: `${original.slice(to, to + 110)}${to + 110 < original.length ? "…" : ""}`,
      };
    }
    found.push({ ...d, departmentName: names.get(d.department) ?? d.department, score, foundIn, snippet });
  }

  // The counts beside each kind and department are what choosing it would leave.
  const count = <T extends string>(list: Hit[], of: (h: Hit) => T) => list.reduce((m, h) => m.set(of(h), (m.get(of(h)) ?? 0) + 1), new Map<T, number>());
  const kindOk = (h: Hit) => !s.kinds.length || s.kinds.includes(h.type);
  const deptOk = (h: Hit) => !s.department || h.department === s.department;
  const kinds = count(found.filter(deptOk), (h) => h.type);
  const depts = count(found.filter(kindOk), (h) => h.department);

  const list = found.filter((h) => kindOk(h) && deptOk(h)).sort((a, b) => {
    if (s.sort === "title") return a.title.localeCompare(b.title) || a.code.localeCompare(b.code);
    if (s.sort === "newest") return (b.effectiveDate ?? "").localeCompare(a.effectiveDate ?? "") || a.code.localeCompare(b.code);
    if (s.sort === "code") return a.code.localeCompare(b.code);
    return b.score - a.score || a.code.localeCompare(b.code);
  });
  const pages = Math.max(1, Math.ceil(list.length / s.size));
  const page = Math.min(s.page, pages);
  return {
    total: list.length, page, pages, hits: list.slice((page - 1) * s.size, page * s.size),
    kinds: DOC_TYPES.filter((k) => kinds.has(k)).map((value) => ({ value, n: kinds.get(value)! })),
    departments: [...depts].map(([value, n]) => ({ value, name: names.get(value) ?? value, n })).sort((a, b) => a.name.localeCompare(b.name)),
    unread, noText,
  };
}

/**
 * Reads the words of the PDFs that can open in the Navigator and are not read yet, at most `limit` of them. A file
 * with no words (a scan) is kept as empty, so it is counted and not tried again. Returns how many were read.
 */
export async function readFileTexts(db: Db, dir: string, limit = 500): Promise<number> {
  const rows = db.prepare(
    `SELECT DISTINCT COALESCE(i.effective_sha256, i.file_sha256) AS hash FROM issues i JOIN documents d ON d.id = i.document_id
     JOIN files f ON f.sha256 = COALESCE(i.effective_sha256, i.file_sha256) AND f.mime = 'application/pdf'
     WHERE d.cancelled = 0 AND i.status IN ('draft', 'in_review', 'approved', 'effective')
       AND NOT EXISTS (SELECT 1 FROM file_texts t WHERE t.sha256 = f.sha256) LIMIT ?`,
  ).all(limit) as { hash: string }[];
  if (!rows.length) return 0;
  const { extractText } = await import("unpdf");
  for (const { hash } of rows) {
    let bytes: Buffer;
    try {
      bytes = readFile(dir, hash);
    } catch {
      continue; // a missing or altered file is found and reported by the nightly checks; its words stay unread
    }
    let content = "";
    try {
      content = cleanText((await extractText(new Uint8Array(bytes), { mergePages: true })).text);
    } catch {
      // not a PDF its words can be read from: kept as empty, and counted on the search screen
    }
    db.prepare("INSERT OR REPLACE INTO file_texts (sha256, content, made_at) VALUES (?, ?, ?)").run(hash, content, nowIso());
  }
  return rows.length;
}

// ── Saved searches: a person's own (NV-06) ──

export type SavedSearch = { id: number; name: string; query: string };

export function savedSearches(db: Db, user: User): SavedSearch[] {
  return db.prepare("SELECT id, name, query FROM saved_searches WHERE user_id = ? ORDER BY name").all(user.id) as SavedSearch[];
}

export function saveSearch(db: Db, user: User, name: string, query: string) {
  const text = name.replace(/\s+/g, " ").trim();
  if (text.length < 2 || text.length > 60) throw new AegisError("Please give the search a name of 2 to 60 characters.");
  const clean = queryString(parseQuery(new URLSearchParams(query)), { page: 1 });
  if (!clean) throw new AegisError("There is nothing to save yet. Search for something first.");
  if ((db.prepare("SELECT COUNT(*) AS n FROM saved_searches WHERE user_id = ?").get(user.id) as { n: number }).n >= 50) throw new AegisError("You have 50 saved searches. Remove one first.");
  db.prepare("INSERT INTO saved_searches (user_id, name, query, saved_at) VALUES (?, ?, ?, ?) ON CONFLICT(user_id, name) DO UPDATE SET query = excluded.query, saved_at = excluded.saved_at").run(user.id, text, clean, nowIso());
}

export function removeSearch(db: Db, user: User, id: number) {
  db.prepare("DELETE FROM saved_searches WHERE id = ? AND user_id = ?").run(id, user.id);
}
