import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
// A form on the pages it is printed on, DC-43: each part is broken on purpose, its test is run, the file is restored, and
// the test must FAIL.
const RI = "src/lib/rich.ts", FI = "src/lib/form-import.ts", SI = "src/lib/sop-import.ts", PP = "src/paper/paper.ts", RP = "src/paper/rich-paper.ts", PG = "src/paper/pages.mjs", CO = "src/ui/writing/commands.ts";
const T = "tests/forms.test.ts", W = "tests/word-paste.test.ts", B1 = "tests/sop-brief.test.ts";
const B = [
  ["1 an SOP lies on its side", RI, " || (doc.attrs.wide && kind !== \"Form\")", "", T, "DC-43"],
  ["2 a place to write on has no bounds", RI, "(v as number) >= 1 && (v as number) <= MAX_LINES)", "true)", T, "DC-43"],
  ["3 a text saved before has another fingerprint", RI, "(((k === \"wide\" || k === \"bare\") && v === false) || (k === \"high\" && v === null) ? undefined : v)", "v", T, "DC-43"],
  ["4 an empty form goes for review", RI, "\"procedure\", \"body\", \"form\"]);", "\"procedure\", \"body\"]);", T, "DC-43"],
  ["5 the empty cells of a form keep it from going", RI, "isBare2(b) && !form)", "isBare2(b))", T, "DC-43"],
  ["6 a sheet on its side is read as one that stands", FI, "const wide = pages(body!, \"w:pgSz\").some(", "const wide = !body && pages(body!, \"w:pgSz\").some(", T, "DC-43"],
  ["7 cells merged in Word come apart", FI, "if (merge && val(merge) !== \"restart\" && up) up.down += 1;", "if (false) up!.down += 1;", T, "DC-43"],
  ["8 the rows lose the height the hand needs", FI, "high: high ? Math.max(", "high: high < 0 ? Math.max(", T, "DC-43"],
  ["9 the second row of headings is a row to fill in", FI, "const heads = headRows(rows, inside, trs);", "const heads = 1;", T, "DC-43"],
  ["10 a table from right to left is not turned round", FI, "if (back) for (const row of rows) row.reverse();", "", T, "DC-43"],
  ["11 a picture that was not read is not told", FI, "if (drawn) checks.push(", "if (false) checks.push(", T, "DC-43"],
  ["12 the line for the signatures at the foot of Word's page is lost", FI, "...blocks, ...foot.filter(forPen)]", "...blocks]", T, "DC-43"],
  ["13 what stood at the head of Word's page is left out in silence", FI, "if (left.length) checks.push(", "if (false) checks.push(", T, "DC-43"],
  ["14 the head of the first page is not the one that is read", SI, "(on(kid(last, \"w:titlePg\")) && of(\"first\")) || of(\"default\")", "of(\"default\")", T, "DC-43"],
  ["15 the lines of a file made for Arabic change sides", FI, "bidi ? on(bidi) : styleRtl(styles, styleId);", "bidi ? on(bidi) : false;", T, "DC-43"],
  ["16 names on one line run into each other", FI, "run.push(...linesOf(p, this.full));", "run.push(p);", T, "DC-43"],
  ["17 larger dots leave no more room than small ones", FI, "large = points > DOT_PT + 1 ? points / DOT_PT : 1;", "large = 1;", T, "DC-43"],
  ["18 lines set side by side fall under each other", FI, "if (columns.length > 1) out.push(sideBySide(", "if (columns.length > 99) out.push(sideBySide(", T, "DC-43"],
  ["19 its paper prints upright", PP, "@page { size: A4 landscape; }", "", T, "DC-43"],
  ["20 a draft of a form does not say it is one", RP, "\"Effective copy\" : \"Draft, not for use\"", "\"Effective copy\" : \"\"", T, "DC-43"],
  ["21 a letter takes away the lines that are chosen", CO, "  if (!(sel instanceof NodeSelection)) return false;\n  let at = sel.to;", "  return false;\n  let at = sel.to;", T, "DC-43"],
  ["22 dots typed in an SOP become a space", CO, "if (!isForm(s) || line.type !== N.paragraph) return null;", "if (line.type !== N.paragraph) return null;", T, "DC-43"],
  ["23 the heading of a table is moved off its head", CO, "if ($f.index(row - 1) < heads) return \"The heading of a table stays at its head.\";", "", T, "DC-43"],
  ["24 a form of one page goes over onto a second", PG, "text: 251, body: 150 }", "text: 251, body: 145 }", W, "DC-43"],
  ["25 the words over lines to write on stay behind them", PG, "keep: !!after(el)?.matches(\".wls\") });", "keep: false });", W, "DC-43"],
  ["26 the release before cannot open a form saved on its pages", "src/lib/sop-text.ts", "rich?.attrs?.kind === \"Form\" ? { ...text, pages: rich }", "rich?.attrs?.kind === \"form\" ? { ...text, pages: rich }", T, "DC-43"],
  ["27 a form whose last words are not saved is asked for as a form nobody wrote", "src/lib/pack.ts", "if (open.length) throw", "if (false) throw", T, "DC-43"],
  ["28 what is copied from a form into an SOP stays what only a form has", CO, "if (!isForm(s)) return new Slice(", "if (false) return new Slice(", T, "DC-43"],
  ["29 the rows of a form's table stay tall in an SOP", RI, "return b.type === N.table ? N.table.create({ cols: b.attrs.cols }, inside) : b.copy(inside);", "return b.copy(inside);", T, "DC-43"],
  ["30 an SOP is saved with a box the release before cannot open", RI, " || (kind !== \"Form\" && holdsPen(doc))", "", T, "DC-43"],
  ["31 a sign of Word is dropped from a form", FI, "          else put(signOf(k), marks);\n", "", T, "DC-43"],
  ["32 a sign of Word is dropped from an SOP", SI, "      else if (k.name === \"w:sym\") add(signOf(k), bold);\n", "", B1, "DC-23"],
  ["33 a microgram is read as a milligram", SI, "  return SIGNS[font] ? s.replace(", "  return !SIGNS ? s.replace(", T, "DC-43"],
  ["34 a sign that is not known is passed over in silence", SI, "    ...(signs ? [", "    ...(signs < 0 ? [", T, "DC-43"],
  ["35 a footnote is left out in silence", SI, "    ...(notes ? [", "    ...(notes < 0 ? [", T, "DC-43"],
  ["36 an SOP does not tell what was not read", SI, "...(checks.length ? { checks } : {}) };", "};", B1, "DC-23"],
  ["37 what Claude placed does not tell what was not read", "src/lib/sop-reader.ts", "...(source.kind.kind === \"docx\" ? wordNotRead(bytes) : []),", "", "tests/sop-reader.test.ts", "DC-26"],
  ["38 a list has as many levels as a file says", SI, "Math.min(8, Math.max(0, Math.trunc(Number(v ?? 0)) || 0))", "Math.max(0, Math.trunc(Number(v ?? 0)) || 0)", T, "DC-43"],
  ["39 letters of any size make a space of any length", FI, "Math.min(MAX_PT, Number(val(kid(kid(k, \"w:rPr\"), \"w:sz\")) ?? 0) / 2)", "Number(val(kid(kid(k, \"w:rPr\"), \"w:sz\")) ?? 0) / 2", T, "DC-43"],
  ["40 a table as wide as a file says is read", FI, "if (width > MAX_COLUMNS) throw", "if (false) throw", T, "DC-43"],
  ["41 a long run of dots holds the server", FI, "/(?<![.…_·])[.…_·]{2,}", "/[.…_·]{2,}", T, "DC-43"],
  ["42 many small parts fill the memory together", "src/lib/word.ts", "limits.maxBytes - unpacked", "limits.maxBytes", B1, "DC-23"],
];
// node scripts/breaks/form-pages.mjs 7,19 runs only those, to finish a run that was cut.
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
