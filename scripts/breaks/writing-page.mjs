import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
// The writing page, DC-36 to DC-39: each part is broken on purpose, its test is run, the file is restored, and the test
// must FAIL. The browser side (keep.ts) and the paste from Word and the pages (paste.ts, pages.mjs) have files of their own.
const SW = "src/lib/sop-writing.ts", WS = "src/lib/store/writing-schema.ts", RI = "src/lib/rich.ts", CM = "src/ui/writing/commands.ts", TB = "src/ui/writing/tables.ts";
const KE = "src/ui/writing/keep.ts", PS = "src/ui/writing/paste.ts", PG = "src/paper/pages.mjs", PK = "src/lib/pack.ts", RP = "src/paper/rich-paper.ts", RT = "app/(app)/documents/[code]/write/words/route.ts";
const T = "tests/writing.test.ts", K = "tests/keeping.test.ts", W = "tests/word-paste.test.ts";
const B = [
  ["1 two people write one text at once", SW, "if (!row || row.tab === null || row.tab === tab) return null;", "return null;", T, "DC-36 one person writes"],
  ["2 somebody still typing is taken over", SW, "if (by && !by.mine && !by.silent) throw", "if (false) throw", T, "DC-36 after ten minutes"],
  ["3 a text taken over leaves no record", SW, "    if (by && !by.mine) {\n      audit(", "    if (false) {\n      audit(", T, "DC-36 after ten minutes"],
  ["4 an older page writes over newer words", SW, "    if ((row?.revision ?? 0) !== input.revision) throw new NotKept(\"behind\", behind(doc));\n    const text = ", "    const text = ", T, "DC-36 a page left open"],
  ["5 an older page saves over a newer version", SW, "if ((input.base ?? null) !== base) throw", "if (false) throw", T, "DC-36 a page left open"],
  ["6 a page that closes keeps the text to itself", SW, "SET tab = NULL WHERE issue_id = ? AND tab = ? AND writer_id = ?", "SET tab = NULL WHERE issue_id = ? AND tab = ? AND writer_id = ? AND 0", T, "DC-36 a page that closes"],
  ["7 words taken away again stand as not saved", SW, "ahead = json !== says;", "ahead = true;", T, "DC-19 DC-36 saving makes a version"],
  ["8 a text without the sections of its template is kept", RI, "|| shapeOf(doc) !== SHAPE[kind].join() ||", "||", T, "DC-36 a text of another shape"],
  ["9 a picture AEGIS does not have is kept in a text", SW, "if (picturesIn(tree).some((sha) => !known.has(sha))) throw", "if (false) throw", T, "DC-36 a text of another shape"],
  ["10 any file is kept as a picture", SW, "if (!size || !size.width || !size.height) throw", "if (false) throw", T, "DC-36 DC-07 a picture"],
  ["11 the database lets a picture be changed", WS, "CREATE TRIGGER sop_pictures_no_change BEFORE UPDATE ON sop_pictures\nBEGIN SELECT RAISE(ABORT, 'A picture of a text is never changed. Put in another one instead.'); END;\n", "", T, "DC-36 DC-07 a picture"],
  ["12 the database lets a picture be deleted", WS, "CREATE TRIGGER sop_pictures_no_delete BEFORE DELETE ON sop_pictures\nBEGIN SELECT RAISE(ABORT, 'A picture of a text is never deleted: an earlier version may show it.'); END;", "", T, "DC-36 DC-07 a picture"],
  ["13 words are kept on the way while it is under review", WS, "CREATE TRIGGER sop_drafts_of_a_draft BEFORE UPDATE ON sop_drafts\nWHEN NEW", "CREATE TRIGGER sop_drafts_of_a_draft BEFORE UPDATE ON sop_drafts\nWHEN 0 AND NEW", T, "DC-31 DC-36 under review"],
  ["14 another site keeps words in AEGIS", RT, "if (!fromHere(request)) return", "if (false) return", K, "DC-36 AEGIS answers only its own page"],
  ["15 whoever types without a pause is never kept", KE, "later(Math.max(0, Math.min(QUIET, since + LATEST - Date.now())))", "later(QUIET)", K, "DC-36 this browser has the words"],
  ["16 this browser keeps no copy of the words", KE, "      quick ||= window.setTimeout(jot, NEAR);\n", "", K, "DC-36 this browser has the words"],
  ["17 the last words are not put back", KE, "        if (!r.held && !looked) look();\n", "", K, "DC-36 a computer that stops"],
  ["18 old words of this browser are written over newer ones", KE, "if (draft && kept.revision === revision && kept.base === base) {", "if (draft) {", K, "DC-36 words of a window"],
  ["19 a lost answer sends the author back to older words", KE, "    if (where.words === \"offline\") return ask().then(() => (where.words === \"offline\" ? undefined : keep()));\n", "", K, "DC-36 a connection that comes back"],
  ["20 the last letter goes with the page", KE, "JSON.stringify(dirty ? { tab, revision, text: s.text() } : { tab })", "JSON.stringify({ tab })", K, "DC-36 a page closed"],
  ["21 a change under review is lost with its page", KE, "    if (closed) return;\n    jot();\n    if (!draft || where", "    if (closed || !draft) return;\n    jot();\n    if (!draft || where", K, "DC-31 DC-36 under review nothing goes"],
  ["22 a window made by copying another takes its name", KE, "if (!id || !(await own(id))) {", "if (!id) {", K, "DC-36 a second window"],
  ["23 a window that was away writes without asking", KE, "|| Date.now() - asked > AWAY) void ask();", ") void ask();", K, "DC-36 a window that was away"],
  ["24 what the boxes of before kept is lost", KE, "if (text && JSON.stringify(text) !== now) s.offer(", "if (false) s.offer(", K, "DC-36 what the boxes"],
  ["25 the lines after a table count from one again", RI, "        line += b.childCount;\n", "", T, "DC-36 every word"],
  ["26 a copied step takes the name of the first", CM, "      oneOfEach(trs, before.doc, state.doc, tr);\n", "", T, "DC-37 a copy of a step"],
  ["27 a number of another document is taken for a step", RI, "return OF_ANOTHER.test(line.slice(out.at(-1)!.to)) || ", "return ", T, "DC-37 a number that belongs"],
  ["28 a line whose step is gone is not told", RI, "if (node.type === N.ref && !n.of.has(node.attrs.to)) add(", "if (false) add(", T, "DC-37 a copy of a step"],
  ["29 a section of the template is taken out", CM, "if (shapeOf(tr.doc) === shapeOf(state.doc)) return true;", "return true;", T, "DC-37 the sections are fixed"],
  ["30 a page open for reading is written on", CM, "      if (!mayWrite()) {", "      if (false) {", T, "DC-37 the sections are fixed"],
  ["31 a column is narrower than its longest word", TB, "w[i] = c < least[i] ? least[i] : c - ", "w[i] = c < least[i] ? c : c - 0 * ", T, "DC-38 the columns"],
  ["32 words struck in Word come into the text", PS, "  gone.forEach((e) => e.remove());\n", "", W, "DC-37 words struck"],
  ["33 the author is not told what was struck", PS, "struck: t.struck.filter(own).map((x) => x.text)", "struck: []", W, "DC-37 words struck"],
  ["34 a picture that did not come leaves nothing", PS, "      lose(img);\n      continue;", "      img.remove();\n      continue;", W, "DC-37 a picture of Word"],
  ["35 the numbers typed in Word stay in the words", PS, "      mark?.remove();\n      const words = ", "      const words = ", W, "DC-37 a whole SOP"],
  ["36 a line at the end of a page is cut", PG, "    if (u.bottom - start > BODY + 0.75) {", "    if (u.bottom - start > BODY + 60) {", W, "DC-38 no line is cut"],
  ["37 a table goes on without its headings", PG, "    gap.after(...b.head.map(headAgain));\n", "", W, "DC-38 no line is cut"],
  ["38 a heading stays alone at the foot of a page", PG, "      while (j > from && (units[j].stay || units[j - 1].keep)) j--;\n", "", W, "DC-38 no line is cut"],
  ["39 what an author types is read as part of the page", RP, "const s = c.isText ? esc(c.text!) :", "const s = c.isText ? c.text! :", T, "DC-38 the paper prints"],
  ["40 an empty section goes for review", RI, "new Set([\"purpose\", \"scope\", \"responsibilities\", \"procedure\", \"body\", \"form\"])", "new Set([\"purpose\", \"responsibilities\", \"procedure\", \"body\", \"form\"])", T, "DC-39 what is not finished"],
  ["41 half a row goes for review", RI, "    if (first || rest) add(starts[r] + 2", "    if (false) add(starts[r] + 2", T, "DC-39 an empty section"],
  ["42 a picture that did not come goes for review", RI, "if (node.type === N.paragraph && node.textContent.includes(LOST.slice(0, 20))) add(", "if (false) add(", T, "DC-39 an empty section"],
  ["43 a row taller than a page goes for review", RI, "  if (doc.attrs.tall) out.push(", "  if (false) out.push(", T, "DC-39 an empty section"],
  ["44 words nobody saved go for review", PK, "  if (unsaved) return [", "  if (false) return [", T, "DC-39 words nobody saved"],
  ["45 the database sends words nobody saved for review", WS, "WHEN OLD.status = 'draft' AND NEW.status = 'in_review' AND EXISTS (", "WHEN 0 AND OLD.status = 'draft' AND NEW.status = 'in_review' AND EXISTS (", T, "DC-39 words nobody saved"],
  ["46 what is pasted late takes away the words typed since", CM, "if (touched) p.from = p.to = map.map(p.from, -1);", "if (touched) { p.from = map.map(p.from, -1); p.to = map.map(p.to, 1); }", T, "DC-37 what is pasted late"],
  ["47 what is pasted late goes where the author is by now", CM, "  h.dispatch(between(h.state, at));\n  places.add(here);\n", "  places.add(here);\n", T, "DC-37 what is pasted late"],
  ["48 the author is taken away from their line by a late paste", CM, "    h.dispatch(between(h.state, here).scrollIntoView());\n", "", T, "DC-37 what is pasted late"],
  ["49 a release without its packages beside it stops the update, and the way back", "scripts/open-with.ts", "      return next(name, { ...context, parentURL: import.meta.url });", "      throw error;", "tests/night.test.ts", "BR-08 the code of an update"],
  ["50 words come in a new row while it is under review", WS, "CREATE TRIGGER sop_drafts_of_a_draft_new BEFORE INSERT ON sop_drafts\nWHEN NEW", "CREATE TRIGGER sop_drafts_of_a_draft_new BEFORE INSERT ON sop_drafts\nWHEN 0 AND NEW", T, "DC-31 DC-36 under review"],
];
// node scripts/breaks/writing-page.mjs 7,38,39 runs only those, to finish a run that was cut.
const only = (process.argv[2] ?? "").split(",").filter(Boolean);
let bad = 0;
for (const [name, file, from, to, test, filter] of B.filter(([n]) => !only.length || only.includes(n.split(" ")[0]))) {
  const was = readFileSync(file, "utf8");
  const text = was.replace(/\r\n/g, "\n");
  if (text.split(from).length !== 2) { console.log(`?? ${name}: not found once`); bad++; continue; }
  writeFileSync(file, text.replace(from, () => to));
  const r = spawnSync("node", ["node_modules/vitest/vitest.mjs", "run", test, "-t", filter], { encoding: "utf8" });
  writeFileSync(file, was);
  const out = (r.stdout + r.stderr).replace(/\x1b\[[0-9;]*m/g, "");
  const m = out.match(/Tests\s+(.*)/);
  const failed = /Tests\s+\d+ failed/.test(out); // a test ran and failed; one that could not start proves nothing
  if (!failed) bad++;
  console.log(`${failed ? "OK  " : "MISS"} ${name}: ${m ? m[1] : "no summary"}`);
}
console.log(bad ? `${bad} not proven` : "every fix proven");
