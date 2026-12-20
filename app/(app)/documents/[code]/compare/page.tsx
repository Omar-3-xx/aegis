import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { comparable, compareIssues, FROM_LABEL, type IssueText, type Para, type Row } from "@/lib/compare";
import { codeWithVersion, getDocument, opensDocument, pad, STATUS_LABELS } from "@/lib/documents";
import { filesDir } from "@/lib/files";
import { dataDir } from "@/lib/store/db";
import { countOf } from "@/lib/words";
import { db, requireUser } from "@/server/context";
import { PageHead, Section } from "@/ui/ui";

export async function generateMetadata({ params }: { params: Promise<{ code: string }> }) {
  return { title: `Compare the issues of ${decodeURIComponent((await params).code)}` };
}

const fromWords = (t: IssueText) => (t.from ? FROM_LABEL[t.from] : "");

/** DC-28: what changed between two issues of a document, word by word. Only issues the person may read (DC-09). */
export default async function CompareIssues({ params, searchParams }: { params: Promise<{ code: string }>; searchParams: Promise<{ from?: string; to?: string; all?: string }> }) {
  const user = await requireUser();
  const store = db();
  const doc = getDocument(store, decodeURIComponent((await params).code));
  if (!doc || !opensDocument(store, user, doc.id)) notFound();
  const asked = await searchParams;
  const issues = comparable(store, user, doc.id);
  const back = (
    <p className="acts noprint" style={{ marginTop: 14 }}>
      <Link className="btn ghost" href={`/documents/${doc.code}`}>
        Back to {doc.code}
      </Link>
    </p>
  );
  if (issues.length < 2) {
    return (
      <>
        <PageHead eyebrow="Compare issues" code={doc.code} title={doc.title} lead="There is only one issue of this document that you may read, so there is nothing to compare yet.">
          {back}
        </PageHead>
      </>
    );
  }
  const toNo = Number(asked.to) || issues[0].issue_no;
  const fromNo = Number(asked.from) || (issues.find((i) => i.issue_no < toNo) ?? issues[1]).issue_no;
  let c: Awaited<ReturnType<typeof compareIssues>>;
  try {
    c = await compareIssues(store, filesDir(dataDir()), user, doc.code, fromNo, toNo);
  } catch {
    notFound();
  }
  const all = asked.all === "1";
  const label = (n: number) => `Issue ${pad(n, 2)}`;
  const nothing = c.fromText.from && c.toText.from && !c.rows.some((r) => r.kind !== "same");
  const href = (more: Record<string, string>) => `/documents/${doc.code}/compare?${new URLSearchParams({ from: String(c.from.issue_no), to: String(c.to.issue_no), ...more })}`;
  const pdf = c.fromText.from === "pdf" || c.toText.from === "pdf";

  return (
    <>
      <PageHead
        eyebrow="Compare issues"
        code={codeWithVersion(doc, c.to.issue_no)}
        title={doc.title}
        lead={`What changed from ${label(c.from.issue_no).toLowerCase()} (${STATUS_LABELS[c.from.status]}) to ${label(c.to.issue_no).toLowerCase()} (${STATUS_LABELS[c.to.status]}).`}
      >
        {back}
      </PageHead>

      <form className="row noprint" method="get" action={`/documents/${doc.code}/compare`}>
        <label className="fld">
          <span>From</span>
          <select name="from" defaultValue={c.from.issue_no}>
            {issues.map((i) => (
              <option key={i.id} value={i.issue_no}>
                {label(i.issue_no)} · {STATUS_LABELS[i.status]}
              </option>
            ))}
          </select>
        </label>
        <label className="fld">
          <span>To</span>
          <select name="to" defaultValue={c.to.issue_no}>
            {issues.map((i) => (
              <option key={i.id} value={i.issue_no}>
                {label(i.issue_no)} · {STATUS_LABELS[i.status]}
              </option>
            ))}
          </select>
        </label>
        <button className="btn" type="submit">
          Compare
        </button>
      </form>

      {!c.fromText.from || !c.toText.from ? (
        <p className="note" role="status">
          {[c.fromText, c.toText].map((t) => (t.from ? "" : t.why)).filter(Boolean).join(" ")} Open its signed paper from the document&apos;s page instead.
        </p>
      ) : (
        <Section
          title={nothing ? "No change in the words" : "What changed"}
          count={nothing ? undefined : [c.counts.changed && countOf(c.counts.changed, "paragraph changed", "paragraphs changed"), c.counts.added && `${c.counts.added} put in`, c.counts.removed && `${c.counts.removed} taken out`].filter(Boolean).join(" · ")}
        >
          <p className="small muted">
            {label(c.from.issue_no)} is read from {fromWords(c.fromText)}, {label(c.to.issue_no).toLowerCase()} from {fromWords(c.toText)}. Words taken out are struck through; words put in are
            underlined in red.{pdf ? " Read from a PDF, a page head, a footer or a page number may show as a change." : ""}
          </p>
          {nothing ? null : (
            <>
              <p className="acts noprint">
                {all ? (
                  <Link className="btn ghost" href={href({})}>
                    Only the changes
                  </Link>
                ) : (
                  <Link className="btn ghost" href={href({ all: "1" })}>
                    The whole text, with the changes
                  </Link>
                )}
              </p>
              <Changes rows={c.rows} all={all} />
            </>
          )}
        </Section>
      )}
    </>
  );
}

const KIND_WORD = { changed: "Changed", added: "Put in", removed: "Taken out", same: "" } as const;

function Text({ para, children }: { para: Para; children: ReactNode }) {
  return para.heading ? <b className="h">{children}</b> : <span>{children}</span>;
}

/** The rows; with only the changes, each change carries the section it is in. */
function Changes({ rows, all }: { rows: Row[]; all: boolean }) {
  let section = "";
  const items: ReactNode[] = [];
  rows.forEach((r, n) => {
    const para = r.kind === "changed" ? r.to : r.para;
    const where = section;
    if (para.heading && r.kind !== "removed") section = para.text;
    if (!all && r.kind === "same") return;
    items.push(
      <li key={n} className={r.kind}>
        <span className="k">{KIND_WORD[r.kind]}</span>
        <div>
          {!all && where && !para.heading ? <span className="where">{where}</span> : null}
          {r.kind === "changed" ? (
            <Text para={r.to}>
              {r.pieces.map((p, i) => (p.kind === "same" ? <span key={i}>{p.text}</span> : p.kind === "del" ? <del key={i}>{p.text}</del> : <ins key={i}>{p.text}</ins>))}
            </Text>
          ) : r.kind === "added" ? (
            <Text para={r.para}>
              <ins>{r.para.text}</ins>
            </Text>
          ) : r.kind === "removed" ? (
            <Text para={r.para}>
              <del>{r.para.text}</del>
            </Text>
          ) : (
            <Text para={r.para}>{r.para.text}</Text>
          )}
        </div>
      </li>,
    );
  });
  return <ol className="cmp">{items}</ol>;
}
