import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { copyLabel } from "@/lib/copies";
import { addToPile, pileFrom, pileOf, SCAN_MODES, scansCopies, type ScanLine, type ScanMode } from "@/lib/copy-scan";
import { codeWithVersion } from "@/lib/documents";
import { publicMessage } from "@/lib/errors";
import { cairoDay } from "@/lib/time";
import { countOf } from "@/lib/words";
import { db, requireUser } from "@/server/context";
import { ActionForm } from "@/ui/client";
import { CopyLink, CopyTable, Stands } from "@/ui/copy-parts";
import { Send, Short } from "@/ui/quality-forms";
import { PageHead, Section, Table } from "@/ui/ui";
import { destroyCopiesAction, returnCopiesAction } from "../actions";

export const metadata = { title: "Scan printed copies" };

type Query = { mode?: string; pile?: string; scan?: string };
const here = (mode: ScanMode, pile: number[]) => `/documents/copies/scan?${new URLSearchParams({ mode, ...(pile.length ? { pile: pile.join(",") } : {}) })}`;

/**
 * PC-10: Quality scans the code in the blue stamp of each paper in a pile, the papers that came back or the papers going to
 * the shredder, and records the pile at once. A desk scanner types the code and presses Enter, so the form is a plain one.
 */
export default async function ScanCopies({ searchParams }: { searchParams: Promise<Query> }) {
  const user = await requireUser();
  if (!scansCopies(user)) notFound();
  const store = db();
  const p = await searchParams;
  const mode: ScanMode = p.mode === "destroy" ? "destroy" : "back";
  const pile = pileFrom(p.pile);
  let refused = "";
  if (p.scan !== undefined && p.scan.trim()) {
    let next: number[] | null = null;
    try {
      next = addToPile(store, pile, p.scan);
    } catch (error) {
      refused = publicMessage(error);
    }
    // The address keeps the pile and not the scan, so reloading the page adds nothing twice.
    if (next) redirect(here(mode, next));
  }
  const { lines, out } = pileOf(store, user, pile, mode);
  const ready = lines.filter((l) => l.ready);
  const reason = ready.some((l) => l.reason);
  const today = cairoDay();

  return (
    <>
      <PageHead
        eyebrow="Documents"
        title={
          <>
            Scan the <em>printed copies</em>
          </>
        }
        lead="Scan the square code in the blue stamp of each paper in the pile. AEGIS names each copy and says if it may be recorded, then records the whole pile at once."
      />
      <nav className="views" aria-label="What happens to the pile">
        {(Object.keys(SCAN_MODES) as ScanMode[]).map((m) => (
          <Link key={m} href={here(m, pile)} aria-current={m === mode ? "page" : undefined}>
            {SCAN_MODES[m]}
          </Link>
        ))}
      </nav>
      <form className="f" method="get" action="/documents/copies/scan">
        <input type="hidden" name="mode" value={mode} />
        {pile.length ? <input type="hidden" name="pile" value={pile.join(",")} /> : null}
        <div className="row">
          <label className="fld">
            <span>{mode === "back" ? "Scan a paper that came back" : "Scan a paper going to the shredder"}</span>
            <input name="scan" type="text" autoFocus autoComplete="off" spellCheck={false} maxLength={300} />
            <small>A scanner that reads square codes types it here. Without one, open the copy from the register instead.</small>
          </label>
        </div>
        <button className="btn" type="submit">
          Add to the pile
        </button>
        {refused ? (
          <p className="msg err" role="alert">
            {refused}
          </p>
        ) : lines.length ? (
          <p className="msg" role="status">
            {copyLabel(lines.at(-1)!.copy)} of {codeWithVersion(lines.at(-1)!.copy, lines.at(-1)!.copy.issue_no)} is in the pile. {lines.at(-1)!.ready ? "Scan the next paper." : lines.at(-1)!.says}
          </p>
        ) : null}
      </form>

      <Section title="The pile" count={lines.length}>
        <Table
          rows={lines}
          dim={(l: ScanLine) => !l.ready}
          keyOf={(l: ScanLine) => l.copy.id}
          empty="Nothing scanned yet."
          columns={[
            { label: "Copy", width: "16%", cell: (l: ScanLine) => <CopyLink c={l.copy} /> },
            { label: "Document", width: "26%", cell: (l: ScanLine) => <><Link className="id" href={`/documents/${l.copy.code}`}>{codeWithVersion(l.copy, l.copy.issue_no)}</Link> {l.copy.title}</> },
            { label: "Kept by", width: "20%", cell: (l: ScanLine) => <><b>{l.copy.holder}</b><div className="small muted">{l.copy.place}, {l.copy.department_name}</div></> },
            { label: "Stands", width: "16%", cell: (l: ScanLine) => <Stands store={store} c={l.copy} /> },
            {
              label: "Recorded now",
              cell: (l: ScanLine) => (
                <>
                  <span style={l.ready ? undefined : { color: "var(--sig)" }}>{l.ready ? "Yes. " : "No. "}{l.says}</span>
                  <div className="small">
                    <Link href={here(mode, pile.filter((id) => id !== l.copy.id))}>Take it out of the pile</Link>
                  </div>
                </>
              ),
            },
          ]}
        />
        {/* The form stays once the pile is recorded, so the sentence that says it was recorded stays in view. */}
        {lines.length ? (
          <ActionForm key={mode} action={mode === "back" ? returnCopiesAction : destroyCopiesAction}>
            {ready.length ? (
              <>
                {ready.map((l) => <input key={l.copy.id} type="hidden" name="copy" value={l.copy.id} />)}
                {mode === "back" ? (
                  <div className="row">
                    <Short name="day" type="date" label="Handed back on" value={today} required />
                    <Short name="note" label={reason ? "Why, or where they were found" : "Note, if there is something to say"} max={500} required={reason} />
                  </div>
                ) : (
                  <div className="row">
                    <Short name="day" type="date" label="Destroyed on" value={today} required />
                    <Short name="how" label="How" value="Shredded" required />
                  </div>
                )}
                <Send>Record {countOf(ready.length, "copy", "copies")} {mode === "back" ? "handed back" : "destroyed"}</Send>
              </>
            ) : (
              <p className="small muted">Nothing in the pile can be recorded {mode === "back" ? "as handed back" : "as destroyed"} now.</p>
            )}
          </ActionForm>
        ) : null}
        {lines.length ? (
          <p className="small">
            <Link href={here(mode, [])}>Start a new pile</Link>
          </p>
        ) : null}
      </Section>

      {lines.length ? (
        <Section title={mode === "back" ? "Still out, of the same issues" : "Came back and not in the pile"} count={out.length}>
          <p className="small muted">
            {mode === "back"
              ? "The copies of these old issues that are still to be collected and were not scanned. Each is collected, or reported lost from its own page."
              : "The copies of these issues that came back and were not scanned. Find each paper before it is shredded."}
          </p>
          <CopyTable store={store} rows={out} empty={mode === "back" ? "Every copy of these old issues is in the pile or back already." : "Every copy that came back is in the pile."} named />
        </Section>
      ) : null}
    </>
  );
}
