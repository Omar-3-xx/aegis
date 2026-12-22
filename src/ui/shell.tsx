"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState, useTransition, type CSSProperties, type KeyboardEvent as KeyEvent, type MouseEvent, type ReactNode } from "react";
import type { QuickLink, Shortcut, TreeDocument, TreeFolder } from "@/lib/navigator";
import type { ModuleLink } from "@/lib/screens";
import type { ActState } from "@/server/act";
import type { ModuleDef } from "@/server/modules";
import { clearRecentAction, favouriteAction, presetAction, quickLinkAction, unlinkAction } from "../../app/(app)/navigator/actions";
import { Icon } from "./icons";

/**
 * The parts of AEGIS that have a menu of their own (NV-01, GEN-06): each is its screen with its own short menu beside it.
 * There is one bar and one menu, for everyone alike.
 */
export type ShellRights = { controller: boolean; feedback: boolean };

function moduleOf(modules: ModuleDef[], path: string): ModuleDef | undefined {
  return modules
    .flatMap((m) => m.paths.map((p) => ({ m, p })))
    .filter(({ p }) => path === p || path.startsWith(`${p}/`))
    .sort((a, b) => b.p.length - a.p.length)[0]?.m;
}

export function Shell({ modules, children }: { modules: ModuleDef[]; children: ReactNode }) {
  const path = usePathname();
  const query = useSearchParams();
  const here = moduleOf(modules, path);
  return (
    <div className="deck">
      {here?.menu.length ? <ModuleMenu module={here} path={path} query={query} /> : null}
      <div className="screen">{children}</div>
    </div>
  );
}

function matches(link: ModuleLink, path: string, query: URLSearchParams): number {
  const [p, q] = link.href.split("?");
  if (p !== path) return -1;
  if (p === "/navigator/folder" && query.has("id")) return -1; // Editing a folder is not New Folder.
  const wanted = [...new URLSearchParams(q ?? "")];
  return wanted.every(([k, v]) => query.get(k) === v) ? wanted.length : -1;
}

/** The second column of the original: the module's name, its menu, and the record that is open with a cross to close it. */
function ModuleMenu({ module: m, path, query }: { module: ModuleDef; path: string; query: URLSearchParams }) {
  // The link of this very screen, or of the list it belongs to (one report of the Issue Manager's Reports).
  const folded = m.setUp ?? [];
  const best = [...m.menu, ...folded].map((l) => ({ l, n: matches(l, path, query) })).filter((x) => x.n >= 0).sort((a, b) => b.n - a.n)[0]?.l
    ?? [...m.menu, ...folded].find((l) => l.href !== m.record?.under && !l.href.includes("?") && path.startsWith(`${l.href}/`));
  const at = m.record && path.startsWith(m.record.prefix) ? decodeURIComponent(path.slice(m.record.prefix.length).split("/")[0]) : "";
  const record = !best && m.record && at && (!m.record.label || /^\d+$/.test(at)) ? m.record : null;
  const name = record?.names?.[at] ?? (record?.label ? `${record.label} ${at}` : at);
  return (
    <nav className="modmenu" aria-label={m.name} lang={m.lang} dir={m.lang === "ar" ? "rtl" : undefined}>
      <h2>{m.name}</h2>
      <ul>
        {m.menu.map((l) => (
          <li key={l.href}>
            <Link href={l.href} aria-current={best === l ? "page" : undefined}>
              {l.label}
            </Link>
            {record && l.href === record.under ? (
              <div className="open-record">
                <Link href={record.close} aria-label={`Close ${name}`} title={`Close ${name}`}>
                  <Icon name="cross" size={18} />
                </Link>
                <span aria-current="page">{name}</span>
              </div>
            ) : null}
          </li>
        ))}
      </ul>
      {folded.length ? (
        <details className="setup" open={folded.includes(best!)}>
          <summary>Set up</summary>
          <ul>
            {folded.map((l) => (
              <li key={l.href}>
                <Link href={l.href} aria-current={best === l ? "page" : undefined}>
                  {l.label}
                </Link>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </nav>
  );
}

// ── The tree of documents ──

type Part = "tree" | "quick" | "favourites" | "recent";

const KEPT = "aegis.tree";

type MenuAt = { x: number; y: number; title: string; items: MenuItem[]; from: HTMLElement | null };
type MenuItem = { label: string; href?: string; newTab?: boolean; run?: () => void; off?: boolean; rule?: boolean };

/** NV-01, NV-04: every document this person may see, by department, and under it their own quick links, favourites and what they read lately. */
export function DocumentTree({ tree, quick, favourites, recent, rights }: {
  tree: TreeFolder[]; quick: QuickLink[]; favourites: Shortcut[]; recent: Shortcut[]; rights: ShellRights;
}) {
  const router = useRouter();
  const [part, setPart] = useState<Part | null>("tree");
  const [menu, setMenu] = useState<MenuAt | null>(null);
  const [said, setSaid] = useState<ActState>(null);
  const [, start] = useTransition();
  const [open, setOpen] = useState<Set<string>>(new Set());

  // The folders a person opened stay open when they come back from a document.
  useEffect(() => {
    try {
      const kept: unknown = JSON.parse(sessionStorage.getItem(KEPT) ?? "[]");
      if (Array.isArray(kept) && kept.length) setOpen(new Set(kept.map(String)));
    } catch {
      sessionStorage.removeItem(KEPT);
    }
  }, []);

  useEffect(() => {
    if (!said) return;
    const t = setTimeout(() => setSaid(null), said.ok ? 4000 : 9000);
    return () => clearTimeout(t);
  }, [said]);

  const run = (work: () => Promise<ActState>) => start(async () => setSaid(await work()));
  const favoured = new Set(favourites.map((f) => f.code));
  const quicked = new Map(quick.map((q) => [q.key, q]));

  const toggle = (key: string) => setOpen((was) => {
    const next = new Set(was);
    if (!next.delete(key)) next.add(key);
    sessionStorage.setItem(KEPT, JSON.stringify([...next]));
    return next;
  });

  const show = (e: MouseEvent, title: string, items: MenuItem[]) => {
    e.preventDefault();
    e.stopPropagation();
    const at = e.currentTarget as HTMLElement;
    const box = at.getBoundingClientRect();
    const mouse = e.type === "contextmenu" && e.clientX > 0;
    setMenu({ x: mouse ? e.clientX : box.left, y: mouse ? e.clientY : box.bottom + 2, title, items, from: at });
  };

  const folderMenu = (f: TreeFolder): MenuItem[] => {
    const under = f.key.startsWith("kind:") ? null : f.key;
    const q = quicked.get(f.key);
    const dept = /^(?:dept|kind):([A-Z]{2})/.exec(f.key)?.[1];
    return [
      { label: "Open Folder", href: `/navigator?folder=${f.key}` },
      { label: "Search This Folder", href: `/navigator/search?folder=${f.key}` },
      q && !q.preset ? { label: "Remove from Quick Links", run: () => run(() => quickLinkAction(f.key, false)) } : { label: "Add to Quick Links", off: !!q, run: () => run(() => quickLinkAction(f.key, true)) },
      { label: "New Folder", rule: true, off: !rights.controller || !under, href: `/navigator/folder?under=${under}` },
      { label: "Edit Folder", off: !rights.controller || !f.ownId, href: `/navigator/folder?id=${f.ownId}` },
      { label: "Link an Existing Document", off: !rights.controller || !f.ownId, href: `/navigator/link?folder=${f.ownId}` },
      { label: "New Document", off: !rights.controller || !dept, href: `/documents/new?dept=${dept}${f.key.startsWith("kind:") ? `&type=${f.key.split(":")[2]}` : ""}` },
      { label: "Batch Upload", off: !rights.controller, href: "/navigator/tools/batch" },
      q?.preset ? { label: "Stop Quick Link for Everyone", off: !rights.controller, run: () => run(() => presetAction(f.key, false)) } : { label: "Quick Link for Everyone", off: !rights.controller, run: () => run(() => presetAction(f.key, true)) },
    ];
  };

  const docMenu = (d: Pick<TreeDocument, "code" | "title"> & Partial<TreeDocument>): MenuItem[] => {
    const parent = d.type === "SOP" || d.type === "Policy" || d.type === "Manual";
    return [
      { label: "Read", off: !d.hasFile, href: `/documents/${d.code}?read=1#read` },
      { label: "Open Its Page", href: `/documents/${d.code}` },
      { label: "Save a Copy", off: !d.hasFile, href: `/files/${d.issueId}/file?download=1`, newTab: true },
      { label: "Print", off: !d.hasFile, href: `/files/${d.issueId}/file`, newTab: true },
      favoured.has(d.code) ? { label: "Remove from Favourites", run: () => run(() => favouriteAction(d.code, false)) } : { label: "Add to Favourites", run: () => run(() => favouriteAction(d.code, true)) },
      { label: "Give Feedback", off: !rights.feedback, href: `/navigator/feedback?doc=${d.code}` },
      { label: "New issue", rule: true, off: !rights.controller, href: `/documents/${d.code}` },
      { label: "New Form", off: !rights.controller || !parent, href: `/documents/new?type=Form&parent=${d.code}` },
      { label: "New Appendix", off: !rights.controller || !parent, href: `/documents/new?type=Appendix&parent=${d.code}` },
      { label: "Remove This Link", off: !rights.controller || !d.linkedIn, run: () => run(() => unlinkAction(d.linkedIn!, d.code)) },
    ];
  };

  const findDoc = (code: string, list: TreeFolder[] = tree): TreeDocument | null => {
    const inDocs = (docs: TreeDocument[]): TreeDocument | null => {
      for (const d of docs) {
        if (d.code === code && d.linkedIn === null) return d;
        const below = inDocs(d.docs);
        if (below) return below;
      }
      return null;
    };
    for (const f of list) {
      const hit = inDocs(f.docs) ?? findDoc(code, f.folders);
      if (hit) return hit;
    }
    return null;
  };

  const renderDoc = (d: TreeDocument, level: number, where: string): ReactNode => {
    const key = `${where}/${d.key}`;
    const isOpen = open.has(key);
    return (
      <li key={key}>
        <div className="node" style={{ paddingLeft: 8 + level * 16 }} onContextMenu={(e) => show(e, d.shownCode, docMenu(d))}>
          {d.docs.length ? (
            <button type="button" className={`caret${isOpen ? " open" : ""}`} onClick={() => toggle(key)} aria-expanded={isOpen} aria-label={`Forms and appendices of ${d.code}`} />
          ) : (
            <span className="caret none" />
          )}
          <Link href={`/documents/${d.code}`} title={`${d.shownCode} ${d.title}`}>
            <Icon name={d.linkedIn ? "link" : "page"} />
            <span>
              <b>{d.shownCode}</b> {d.title}
              {d.status !== "effective" ? <i> · {d.statusLabel}</i> : null}
            </span>
          </Link>
          <button type="button" className="more" onClick={(e) => show(e, d.shownCode, docMenu(d))} aria-haspopup="menu" aria-label={`Menu for ${d.code}`}>
            <Icon name="more" size={14} />
          </button>
        </div>
        {d.docs.length && isOpen ? <ul style={spine(level)}>{d.docs.map((c) => renderDoc(c, level + 1, key))}</ul> : null}
      </li>
    );
  };

  const renderFolder = (f: TreeFolder, level: number): ReactNode => {
    const isOpen = open.has(f.key);
    return (
      <li key={f.key}>
        <div className={`node folder${f.count ? "" : " bare"}`} style={{ paddingLeft: 8 + level * 16 }} onContextMenu={(e) => show(e, f.name, folderMenu(f))}>
          <button type="button" className="name" onClick={() => toggle(f.key)} aria-expanded={isOpen}>
            <span className={`caret${isOpen ? " open" : ""}${f.folders.length + f.docs.length ? "" : " none"}`} />
            <Icon name="folder" />
            <span>{f.name}</span>
            {f.limited ? <Icon name="lock" size={12} /> : null}
          </button>
          {f.count ? <span className="n">{f.count}</span> : null}
          <button type="button" className="more" onClick={(e) => show(e, f.name, folderMenu(f))} aria-haspopup="menu" aria-label={`Menu for ${f.name}`}>
            <Icon name="more" size={14} />
          </button>
        </div>
        {isOpen ? (
          f.folders.length + f.docs.length ? (
            <ul style={spine(level)}>
              {f.folders.map((c) => renderFolder(c, level + 1))}
              {f.docs.map((d) => renderDoc(d, level + 1, f.key))}
            </ul>
          ) : (
            <p className="none-here" style={{ paddingLeft: 44 + level * 16 }}>
              Empty
            </p>
          )
        ) : null}
      </li>
    );
  };

  const shortcut = (s: Shortcut, remove?: () => void) => {
    const inTree = findDoc(s.code);
    return (
      <li key={s.code}>
        <div className="node" onContextMenu={(e) => inTree && show(e, s.shownCode, docMenu(inTree))}>
          <Link href={`/documents/${s.code}`}>
            <Icon name="page" />
            <span>
              <b>{s.shownCode}</b> {s.title}
            </span>
          </Link>
          {remove ? (
            <button type="button" className="more" onClick={remove} aria-label={`Remove ${s.code} from Favourites`} title="Remove">
              <Icon name="cross" size={12} />
            </button>
          ) : null}
        </div>
      </li>
    );
  };

  const parts: { id: Part; label: string; count?: number; body: ReactNode; tool?: ReactNode }[] = [
    { id: "tree", label: "AEGIS Navigator", body: tree.length ? <ul className="tree">{tree.map((f) => renderFolder(f, 0))}</ul> : <p className="none-here">No document is Effective yet.</p> },
    {
      id: "quick", label: "Quick Links", count: quick.length,
      body: quick.length ? (
        <ul className="tree">
          {quick.map((q) => (
            <li key={q.key}>
              <div className="node">
                <Link href={`/navigator?folder=${q.key}`} title={q.path}>
                  <Icon name="folder" />
                  <span>
                    {q.name}
                    {q.preset ? <i> · for everyone</i> : null}
                  </span>
                </Link>
                {q.preset ? null : (
                  <button type="button" className="more" onClick={() => run(() => quickLinkAction(q.key, false))} aria-label={`Remove ${q.name} from Quick Links`} title="Remove">
                    <Icon name="cross" size={12} />
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="none-here">Open a folder&apos;s menu and choose Add to Quick Links.</p>
      ),
    },
    {
      id: "favourites", label: "Favourites", count: favourites.length,
      body: favourites.length ? <ul className="tree">{favourites.map((f) => shortcut(f, () => run(() => favouriteAction(f.code, false))))}</ul> : <p className="none-here">Open a document&apos;s menu and choose Add to Favourites.</p>,
    },
    {
      id: "recent", label: "Recently Viewed Documents", count: recent.length,
      tool: recent.length ? (
        <button type="button" className="acc-tool" onClick={() => run(clearRecentAction)} aria-label="Clear the recently viewed list" title="Clear this list">
          <Icon name="bin" size={14} />
        </button>
      ) : null,
      body: recent.length ? <ul className="tree">{recent.map((r) => shortcut(r))}</ul> : <p className="none-here">The documents you open are listed here.</p>,
    },
  ];

  return (
    <>
      {parts.map((p) => (
        <section className="acc" key={p.id}>
          <h2>
            <button type="button" onClick={() => setPart(part === p.id ? null : p.id)} aria-expanded={part === p.id}>
              {p.label}
              {p.count !== undefined ? <span className="n">({p.count})</span> : null}
            </button>
            {p.tool}
          </h2>
          {part === p.id ? <div className="acc-body">{p.body}</div> : null}
        </section>
      ))}
      {said ? (
        <p className={said.ok ? "said" : "said err"} role={said.ok ? "status" : "alert"}>
          {said.message}
        </p>
      ) : null}
      {menu ? <ContextMenu menu={menu} close={() => setMenu(null)} go={(href) => router.push(href)} /> : null}
    </>
  );
}

/** Where the hairline of a level stands: under the caret of the row it belongs to. */
const spine = (level: number) => ({ "--at": `${16 + level * 16}px` }) as CSSProperties;

function ContextMenu({ menu, close, go }: { menu: MenuAt; close: () => void; go: (href: string) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState({ left: menu.x, top: menu.y });
  const end = useCallback((back: boolean) => {
    close();
    if (back) menu.from?.focus();
  }, [close, menu]);

  useEffect(() => {
    const el = box.current!;
    const r = el.getBoundingClientRect();
    setAt({ left: Math.max(8, Math.min(menu.x, window.innerWidth - r.width - 8)), top: Math.max(8, Math.min(menu.y, window.innerHeight - r.height - 8)) });
    el.querySelector<HTMLElement>("[role=menuitem]:not([aria-disabled=true])")?.focus();
    const away = (e: Event) => {
      if (!el.contains(e.target as Node)) end(false);
    };
    const leave = () => end(false);
    window.addEventListener("pointerdown", away);
    window.addEventListener("resize", leave);
    return () => {
      window.removeEventListener("pointerdown", away);
      window.removeEventListener("resize", leave);
    };
  }, [menu, end]);

  function keys(e: KeyEvent) {
    if (e.key === "Escape" || e.key === "Tab") {
      e.preventDefault();
      return end(true);
    }
    const step = { ArrowDown: 1, ArrowUp: -1, Home: -999, End: 999 }[e.key];
    if (!step) return;
    e.preventDefault();
    const items = [...box.current!.querySelectorAll<HTMLElement>("[role=menuitem]:not([aria-disabled=true])")];
    const now = items.indexOf(document.activeElement as HTMLElement);
    const to = Math.abs(step) === 999 ? (step < 0 ? 0 : items.length - 1) : (now + step + items.length) % items.length;
    items[to]?.focus();
  }

  return (
    <div className="ctx" role="menu" aria-label={menu.title} ref={box} style={at} onKeyDown={keys}>
      <p>{menu.title}</p>
      {menu.items.map((i) => (
        <button
          key={i.label}
          type="button"
          role="menuitem"
          className={i.rule ? "rule" : undefined}
          aria-disabled={i.off || undefined}
          tabIndex={-1}
          onClick={() => {
            if (i.off) return;
            end(false);
            if (i.run) i.run();
            else if (i.newTab) window.open(i.href, "_blank", "noopener");
            else if (i.href) go(i.href);
          }}
        >
          {i.label}
        </button>
      ))}
    </div>
  );
}
