import Link from "next/link";
import { notFound } from "next/navigation";
import { getDocument, openIssue, pad, STATUS_LABELS } from "@/lib/documents";
import { canWriteSop, latestSopText, missingParts, sopFacts, sopTextVersions, startingText } from "@/lib/sop-text";
import { showTime } from "@/lib/time";
import { db, requireUser } from "@/server/context";
import { SopWriter } from "@/ui/sop-writer";
import { PageHead, Tag } from "@/ui/ui";
import { makeSopPaperAction, saveSopAction } from "./actions";

export async function generateMetadata({ params }: { params: Promise<{ code: string }> }) {
  return { title: `Write ${decodeURIComponent((await params).code)}` };
}

/**
 * DC-19: the author writes the SOP in the sections of the approved template. AEGIS fills in the rest (code, issue,
 * department, signatories, forms, change history) and makes the paper from it.
 */
export default async function WriteSopPage({ params }: { params: Promise<{ code: string }> }) {
  const user = await requireUser();
  const store = db();
  const doc = getDocument(store, decodeURIComponent((await params).code));
  if (!doc || doc.type !== "SOP") notFound();
  const issue = openIssue(store, doc.id);
  if (!issue || !canWriteSop(store, user, issue.id)) notFound();
  const { text, from } = startingText(store, issue);
  const saved = latestSopText(store, issue.id);
  const facts = sopFacts(store, issue.id);
  const versions = sopTextVersions(store, issue.id);

  return (
    <>
      <PageHead
        eyebrow={`Write the SOP · ${facts.department}`}
        code={doc.code}
        title={doc.title}
        lead="Fill in each section of the SOP template. AEGIS fills in the code, the issue, the department, who prepares, reviews and approves it, its forms and its change history, then lays it out as the controlled paper. The only thing written by hand is the signature."
      >
        <p style={{ marginTop: 10 }}>
          <Tag kind={issue.status}>{`Issue ${pad(issue.issue_no, 2)} · ${STATUS_LABELS[issue.status]}`}</Tag>
          <span className="small muted" style={{ marginLeft: 14 }}>
            {saved ? `Saved ${showTime(saved.saved_at)} by ${saved.saved_by} · version ${versions}` : from === "previous" ? "Starts from the text of the issue before it. Nothing saved for this issue yet." : "Nothing saved yet."}
          </span>
        </p>
        <p className="acts" style={{ marginTop: 12 }}>
          <Link className="btn ghost small" href={`/documents/${doc.code}`}>
            Back to {doc.code}
          </Link>
          {saved ? (
            <a className="btn ghost small" href={`/documents/${doc.code}/paper`} target="_blank" rel="noopener">
              Preview the paper
            </a>
          ) : null}
        </p>
      </PageHead>

      <SopWriter
        initial={text}
        missingAtStart={saved ? missingParts(saved.text) : []}
        forms={facts.forms}
        save={saveSopAction.bind(null, doc.code, issue.id)}
        make={makeSopPaperAction.bind(null, doc.code, issue.id)}
      />
    </>
  );
}
