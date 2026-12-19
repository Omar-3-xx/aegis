import Link from "next/link";
import { PAGE_SIZES, parseQuery, queryString, readFileTexts, savedSearches, searchDocuments, SORTS } from "@/lib/doc-search";
import { filesDir } from "@/lib/files";
import { findFolder, navigatorTree } from "@/lib/navigator";
import { dataDir } from "@/lib/store/db";
import { showDate } from "@/lib/time";
import { can } from "@/lib/users";
import { countOf } from "@/lib/words";
import { db, requireUser } from "@/server/context";
import { ActionForm } from "@/ui/client";
import { Section } from "@/ui/bar";
import { Tag } from "@/ui/ui";
import { removeSearchAction, saveSearchAction } from "./actions";

export const metadata = { title: "Search" };

const PLACES = { code: "code", title: "title", content: "text" } as const;

/** NV-06: the documents this person may open, found by code, title and the words inside the PDF. */
export default async function Search({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireUser();
  const store = db();
  const given = new URLSearchParams();
  for (const [k, v] of Object.entries(await searchParams)) for (const one of Array.isArray(v) ? v : [v]) if (one !== undefined) given.append(k, one);
  const s = parseQuery(given);
  // The nightly run reads every new file; a few are read here, so a paper attached today is found today.
  await readFileTexts(store, filesDir(dataDir()), 4);
  const asked = !!(s.q || s.code || s.title || s.content || s.kinds.length || s.department || s.folder || s.mine || s.favourites);
  const r = searchDocuments(store, user, s);
  const saved = savedSearches(store, user);
  const folder = s.folder ? findFolder(navigatorTree(store, user), s.folder) : null;
  const to = (over: Parameters<typeof queryString>[1]) => `/navigator/search?${queryString(s, { page: 1, ...over })}`;
  const keep = queryString(s, { q: "", code: "", title: "", content: "", phrase: false, mine: false, favourites: false, sort: "best", page: 1 });

  return (
    <>
      <Section title="Search">
        <form className="f wide" method="get" action="/navigator/search">
          <div className="row">
            <label className="fld">
              <span>Words anywhere</span>
              <input type="search" name="q" defaultValue={s.q} maxLength={200} />
            </label>
            <label className={s.code ? "fld" : "fld extra"}>
              <span>In the code</span>
              <input name="code" defaultValue={s.code} maxLength={200} />
            </label>
            <label className={s.title ? "fld" : "fld extra"}>
              <span>In the title</span>
              <input name="title" defaultValue={s.title} maxLength={200} />
            </label>
            <label className={s.content ? "fld" : "fld extra"}>
              <span>In the text of the document</span>
              <input name="content" defaultValue={s.content} maxLength={200} />
            </label>
          </div>
          {[...new URLSearchParams(keep)].map(([k, v]) => (
            <input key={`${k}${v}`} type="hidden" name={k} value={v} />
          ))}
          <div className="acts" style={{ gap: "8px 18px" }}>
            <button className="btn" type="submit">
              Search
            </button>
            <label className="check only-phone more-fields">
              <input type="checkbox" />
              <span>Code, title or text only</span>
            </label>
            <label className="check">
              <input type="checkbox" name="match" value="phrase" defaultChecked={s.phrase} />
              <span>The exact phrase</span>
            </label>
            <label className="check">
              <input type="checkbox" name="mine" value="1" defaultChecked={s.mine} />
              <span>For my job only</span>
            </label>
            <label className="check">
              <input type="checkbox" name="fav" value="1" defaultChecked={s.favourites} />
              <span>My favourites only</span>
            </label>
            <label className="check" style={{ alignItems: "center" }}>
              <span>Sort</span>
              <select name="sort" defaultValue={s.sort} style={{ width: "auto" }}>
                {Object.entries(SORTS).map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            {asked ? <Link href="/navigator/search">Clear</Link> : null}
          </div>
        </form>
      </Section>

      <div className="finder" style={{ marginTop: 20 }}>
        <div>
          {s.folder ? (
            <div className="facet">
              <h3>Folder</h3>
              <Link href={to({ folder: "" })} aria-current="true">
                {folder ? folder.path.join(" / ") : "Not in your Navigator"} <span aria-label="Search everywhere">×</span>
              </Link>
            </div>
          ) : null}
          {r.kinds.length ? (
            <div className="facet">
              <h3>Kind</h3>
              {r.kinds.map((k) => {
                const on = s.kinds.includes(k.value);
                return (
                  <Link key={k.value} href={to({ kinds: on ? s.kinds.filter((x) => x !== k.value) : [...s.kinds, k.value] })} aria-current={on ? "true" : undefined}>
                    {k.value} <span>{k.n}</span>
                  </Link>
                );
              })}
            </div>
          ) : null}
          {r.departments.length ? (
            <div className="facet">
              <h3>Department</h3>
              {r.departments.map((d) => (
                <Link key={d.value} href={to({ department: s.department === d.value ? "" : d.value })} aria-current={s.department === d.value ? "true" : undefined}>
                  {d.name} <span>{d.n}</span>
                </Link>
              ))}
            </div>
          ) : null}
          <div className="facet">
            <h3>Saved Searches</h3>
            {saved.length ? (
              saved.map((x) => (
                <div className="one" key={x.id}>
                  <Link href={`/navigator/search?${x.query}`} style={{ flex: 1 }}>
                    {x.name}
                  </Link>
                  <ActionForm className="inline" action={removeSearchAction.bind(null, x.id)}>
                    <button className="more" type="submit" aria-label={`Remove the saved search ${x.name}`} title="Remove">
                      ×
                    </button>
                  </ActionForm>
                </div>
              ))
            ) : (
              <p className="small muted" style={{ margin: "6px" }}>
                None yet.
              </p>
            )}
            {asked ? (
              <ActionForm className="f" action={saveSearchAction.bind(null, queryString(s))}>
                <label className="fld">
                  <span>Save this search as</span>
                  <input name="name" minLength={2} maxLength={60} required />
                </label>
                <button className="btn ghost small" type="submit">
                  Save
                </button>
              </ActionForm>
            ) : null}
          </div>
        </div>

        <div>
          <p style={{ margin: "0 0 10px" }}>
            <b>{countOf(r.total, "document")}</b>
            {asked ? " found" : can(user, "manageDocuments") ? " in your Navigator" : " you may open"}
          </p>
          {r.hits.map((h) => (
            <article className="hit" key={h.code}>
              <h3>
                <Link href={can(user, "manageDocuments") ? `/navigator?doc=${h.code}` : `/documents/${h.code}`}>
                  <span className="id">{h.shownCode}</span> {h.title}
                </Link>
              </h3>
              <p className="muted">
                {h.type} · {h.departmentName}
                {h.effectiveDate ? ` · Effective ${showDate(h.effectiveDate)}` : ""}
                {h.foundIn.length ? ` · Found in the ${h.foundIn.map((f) => PLACES[f]).join(" and ")}` : ""} {h.status !== "effective" ? <Tag kind={h.status}>{h.statusLabel}</Tag> : null}
              </p>
              {h.snippet ? (
                <p dir="auto">
                  {h.snippet.before}
                  <mark>{h.snippet.match}</mark>
                  {h.snippet.after}
                </p>
              ) : null}
            </article>
          ))}
          {r.total ? (
            <div className="pager">
              {r.page > 1 ? <Link href={to({ page: r.page - 1 })}>Previous</Link> : null}
              <span>
                Page {r.page} of {r.pages}
              </span>
              {r.page < r.pages ? <Link href={to({ page: r.page + 1 })}>Next</Link> : null}
              <span className="muted">
                Show{" "}
                {PAGE_SIZES.map((n) => (
                  <span key={n}>{n === s.size ? <b>{n}</b> : <Link href={to({ size: n })}>{n}</Link>} </span>
                ))}
              </span>
            </div>
          ) : (
            <p className="empty">No document you may open matches. Try fewer words, or part of the code.</p>
          )}
          {r.unread || r.noText ? (
            <p className="note small">
              {r.unread ? `The words of ${countOf(r.unread, "file")} are not read yet. ` : ""}
              {r.noText ? `${countOf(r.noText, "file")} ${r.noText === 1 ? "has" : "have"} no words AEGIS can read (a scan). ` : ""}
              Find {r.unread + r.noText === 1 ? "it" : "them"} by code or title.
            </p>
          ) : null}
        </div>
      </div>
    </>
  );
}
