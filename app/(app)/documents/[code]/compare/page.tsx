import Link from "next/link";
import { notFound } from "next/navigation";
import { comparable, compareIssues, FROM_LABEL, type IssueText } from "@/lib/compare";
import { codeWithVersion, getDocument, opensDocument, pad, STATUS_LABELS } from "@/lib/documents";
import { filesDir } from "@/lib/files";
import { dataDir } from "@/lib/store/db";
import { countOf } from "@/lib/words";
import { db, requireUser } from "@/server/context";
import { Changes } from "@/ui/changes";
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
          title={c.laidOut ? "Only how it is laid out changed" : nothing ? "No change in the words" : "What changed"}
          count={nothing ? undefined : [c.counts.changed && countOf(c.counts.changed, "paragraph changed", "paragraphs changed"), c.counts.added && `${c.counts.added} put in`, c.counts.removed && `${c.counts.removed} taken out`].filter(Boolean).join(" · ")}
        >
          <p className="small muted">
            {label(c.from.issue_no)} is read from {fromWords(c.fromText)}, {label(c.to.issue_no).toLowerCase()} from {fromWords(c.toText)}. Words taken out are struck through; words put in are
            underlined in red.{pdf ? " Read from a PDF, a page head, a footer or a page number may show as a change." : ""}
            {c.laidOut ? " Every word is the same: a table, bold words or the size of a picture changed." : ""}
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
