import { AegisError } from "./audit.ts";
import { copiesOfIssue, copyLabel, getCopy, STANDS, type CopyRow, type Stand } from "./copies.ts";
import { codeWithVersion } from "./documents.ts";
import type { Db } from "./store/db.ts";
import { can, type User } from "./users.ts";

/**
 * PC-10: a pile of printed copies recorded from the code on the paper itself. Quality scans the square code in the blue
 * stamp of each paper that came back, or of each paper going to the shredder. AEGIS names each copy and says whether it
 * may be recorded, then records the pile at once with the rules of PC-05 (returnCopies and destroyCopies, copy-work.ts).
 * Beside the pile it lists the copies of the same issues that are still out, so a paper missing from the pile is seen.
 */
export const SCAN_MODES = { back: "Handed back", destroy: "Destroyed" } as const;
export type ScanMode = keyof typeof SCAN_MODES;
export const PILE_MAX = 200;

/** Quality takes copies back and destroys them (PC-05), so Quality scans them. */
export const scansCopies = (user: User): boolean => can(user, "takeBackCopies");

/** The code in the stamp is the link to the copy, `<site>/c/<number>` (copy-paper.ts). Anything else is not a copy of AEGIS. */
export function copyIdFromScan(scanned: string): number | null {
  const m = /^\s*(?:https?:\/\/[^\s/?#]+)?\/c\/([1-9]\d{0,8})\/?\s*$/i.exec(scanned ?? "");
  return m ? Number(m[1]) : null;
}

/** The pile as the address carries it: copy ids, each once, in the order they were scanned. */
export function pileFrom(value: string | undefined): number[] {
  const ids = (value ?? "").split(",").map(Number).filter((n) => Number.isInteger(n) && n > 0 && n < 1e9);
  return [...new Set(ids)].slice(0, PILE_MAX);
}

/** One more paper scanned: its copy joins the pile, or the person is told plainly why not. */
export function addToPile(db: Db, pile: number[], scanned: string): number[] {
  const id = copyIdFromScan(scanned);
  if (!id) throw new AegisError("That is not the code of a printed copy. Scan the square code in the blue stamp of the paper.");
  const c = getCopy(db, id);
  if (!c) throw new AegisError("No printed copy in AEGIS has that code. The paper may come from another system: give it to Document Control.");
  if (pile.includes(id)) throw new AegisError(`${copyLabel(c)} of ${codeWithVersion(c, c.issue_no)} is in the pile already.`);
  if (pile.length >= PILE_MAX) throw new AegisError(`A pile holds at most ${PILE_MAX} papers. Record these first, then start the next pile.`);
  return [...pile, id];
}

export type ScanLine = { copy: CopyRow; ready: boolean; reason: boolean; says: string };

const OUT: Stand[] = ["to_sign", "in_use", "to_collect"];

/** What may be done with one scanned paper, in the rules of PC-05: the same checks returnCopies and destroyCopies make. */
export function scanLine(c: CopyRow, user: User, mode: ScanMode): ScanLine {
  const no = (says: string): ScanLine => ({ copy: c, ready: false, reason: false, says });
  if (mode === "destroy") {
    if (c.stand === "returned") return { copy: c, ready: true, reason: false, says: "It came back. It is destroyed now." };
    if (c.stand === "destroyed") return no("It is destroyed already.");
    return no(`${STANDS[c.stand]}. Only a copy that was handed back is destroyed: record that it is back first.`);
  }
  if (c.stand === "returned") return no("It is handed back already. Destroy it next.");
  if (!OUT.includes(c.stand) && c.stand !== "lost") return no(`${STANDS[c.stand]}, so it is not handed back.`);
  if (c.holder_id === user.id) return no("You keep this copy. Another person in Quality records that you handed it back.");
  if (c.stand === "to_collect") return { copy: c, ready: true, reason: false, says: "A copy of an old issue. It comes back." };
  if (c.stand === "lost") return { copy: c, ready: true, reason: true, says: "It was reported lost. Say where it was found." };
  return { copy: c, ready: true, reason: true, says: "Still the issue in use. It comes back only with a reason." };
}

export type Pile = { lines: ScanLine[]; out: CopyRow[] };

/**
 * The pile and what is missing from it. Handing back: the copies of the same old issues still to be collected. Destroying:
 * the copies of the same issues that came back and are not in the pile.
 */
export function pileOf(db: Db, user: User, pile: number[], mode: ScanMode): Pile {
  if (!scansCopies(user)) throw new AegisError("Your role does not allow this.");
  const lines = pile.map((id) => getCopy(db, id)).filter((c) => c !== null).map((c) => scanLine(c, user, mode));
  const wanted: Stand[] = mode === "back" ? ["to_collect"] : ["returned"];
  const issues = [...new Set(lines.map((l) => l.copy.issue_id))];
  const out = issues.flatMap((issue) => copiesOfIssue(db, issue)).filter((c) => wanted.includes(c.stand) && !pile.includes(c.id));
  return { lines, out };
}
