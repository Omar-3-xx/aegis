// Wave 1 of "AEGIS - Where Claude can help" (1.52.0, the owner's "Build wave 1" of 20 December 2026): a report filled
// from a file (GEN-08), an SOP checked before its review (DC-29), the training matrix checked against it (TR-21), a CAPA
// plan checked against its cause (CA-09) and the records that describe the same problem (GEN-09), each broken on purpose.
// `node scripts/breaks/claude.mjs --dry` only checks that every place to break is found once.
import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
const T = "tests/claude-advice.test.ts";
const FR = "src/lib/form-reader.ts", QR = "src/lib/quality-record.ts", CA = "src/lib/claude-advice.ts", SC = "src/lib/sop-check.ts", SR = "src/lib/sop-reader.ts", CC = "src/lib/capa-check.ts", SM = "src/lib/similar-records.ts";
const B = [
  // GEN-08
  ["A complaint's file is read only when it is a photograph", FR, "  if (only === \"picture\" && !isPicture(bytes, name)) throw", "  if (false) throw", T, "GEN-08 on a complaint only a photograph"],
  ["A photograph is known by its first bytes, not its name", FR, "    return fileKind(bytes, name).kind === \"image\";", "    return /\\.(png|jpe?g)$/i.test(name);", T, "GEN-08 on a complaint only a photograph"],
  ["The journal says when Claude filled the form, and who checked it", QR, "    const said = filledWith ?", "    const said = false ?", T, "GEN-08 the file is kept"],
  ["The file is kept with the report", QR, "    keepEvidence(db, user, id, null, doc, entry, at);\n  });\n}\n\n// ── Its evidence ──", "  });\n}\n\n// ── Its evidence ──", T, "GEN-08 the file is kept"],
  // DC-29: AEGIS's own checks
  ["A code not in the register is named", SC, "      if (!named) points.push(", "      if (!named && false) points.push(", T, "DC-29 AEGIS checks the codes"],
  ["A form of this SOP that does not exist is named", SC, "        if (!forms.includes(code)) points.push(", "        if (false) points.push(", T, "DC-29 AEGIS checks the codes"],
  ["Its own forms are never named", SC, "  const forms = formsOf(db, doc.id).filter((f) => !f.cancelled).map((f) => f.code);", "  const forms = [];", T, "DC-29 a code cancelled or not yet Effective"],
  ["A code not yet Effective is named", SC, "      else if (!effectiveIssue(db, named.id)) points.push(", "      else if (false) points.push(", T, "DC-29 a code cancelled or not yet Effective"],
  ["An abbreviation the text never uses is named", SC, "    if (term && !alone(esc(term)).test(notAbbreviations)) points.push(", "    if (false) points.push(", T, "DC-29 AEGIS checks the codes"],
  ["A definition the text never uses is named", SC, "    if (term && !termUsed(term, notDefinitions)) points.push(", "    if (false) points.push(", T, "DC-29 AEGIS checks the codes"],
  ["Only the author or Document Control checks it", SC, "  if (!issue || !canWriteSop(db, user, issueId)) throw", "  if (!issue) throw", T, "DC-29 only the author or Document Control"],
  ["Only an SOP is checked", SC, "  if (doc.type !== \"SOP\") throw new AegisError(\"This check is for an SOP.\");", "", T, "DC-29 only the author or Document Control"],
  // DC-29: Claude's part
  ["A role Claude names that is not in the text is dropped", SC, "    if (at) points.push(fromClaude(at.where, `A task is given to", "    points.push(fromClaude(at?.where ?? \"\", `A task is given to", T, "DC-29 a point of Claude's is kept only"],
  ["A role with a row in Responsibilities is not named", SC, "    if (duties.some((d) => d.includes(lower(role)) || lower(role).includes(d))) continue;", "", T, "DC-29 a point of Claude's is kept only"],
  ["A form Claude names that is not in the text is dropped", SC, "    if (at) points.push(fromClaude(at.where, `It names", "    points.push(fromClaude(at?.where ?? \"\", `It names", T, "DC-29 a point of Claude's is kept only"],
  ["One of the SOP's own forms is not named", SC, "    if (own.some((o) => o.includes(lower(title)) || lower(title).includes(o))) continue;", "", T, "DC-29 a point of Claude's is kept only"],
  ["The audit trail says Claude was asked, and that nothing was saved", CA, "  recordEvent(db, actorOf(user), {", "  if (false) recordEvent(db, actorOf(user), {", T, "DC-29 a point of Claude's is kept only"],
  ["A check is asked as a check, not as a file to read", CA, "    return JSON.parse(await ask({ ...request, task: \"check\" })) as T;", "    return JSON.parse(await ask({ ...request })) as T;", T, "DC-29 a point of Claude's is kept only"],
  ["Without the key, AEGIS's own points still stand", CA, "  if (!ask) return { points: own, note:", "  if (!ask) return { points: [], note:", T, "DC-29 AEGIS checks the codes"],
  ["When Claude cannot answer, AEGIS's own points still stand", CA, "    if (error instanceof AegisError) return { points: own, note:", "    if (error instanceof AegisError) return { points: [], note:", T, "DC-29 when Claude cannot answer"],
  ["A failed check is told in the words of a check", SR, "  const said = SAID[task];", "  const said = SAID.read;", T, "DC-29 when Claude cannot answer"],
  ["One check at a time for each person", CA, "  if (checking.has(userId)) throw", "  if (false) throw", T, "DC-29 one check at a time"],
  ["Thirty checks an hour", CA, "  if (recent.length >= CHECKS_PER_HOUR) throw", "  if (false) throw", T, "DC-29 one check at a time"],
  // TR-21
  ["A job title that has the SOP in the matrix is not named", SC, "      if (!title || inMatrix.has(title) || !once(`title:${title}`)) continue;", "      if (!title || !once(`title:${title}`)) continue;", T, "TR-21 each job title"],
  ["A job title AEGIS does not have is dropped", SC, "      const title = known.get(lower(String(raw ?? \"\")));", "      const title = known.get(lower(String(raw ?? \"\"))) ?? String(raw);", T, "TR-21 each job title"],
  ["A role the text does not name is dropped", SC, "    if (!role || !firstIn(role, [\"head\", \"responsibilities\", \"procedure\"])) continue;", "    if (!role) continue;", T, "TR-21 each job title"],
  ["A job title is paired only with a title that has documents", SC, "      const same = [...count.keys()].find((x) => lower(x) === lower(String(p?.same_as ?? \"\")));", "      const same = String(p?.same_as ?? \"\") || undefined;", T, "TR-21 on the matrix"],
  ["Only Quality checks the matrix", SC, "  assertCan(user, \"manageTraining\");\n  const empty = matrixGaps(db).titles;", "  const empty = matrixGaps(db).titles;", T, "TR-21 on the matrix"],
  // CA-09
  ["A result with no number, period or date is named", CC, "  if (p.effective_when.trim() && !COUNTED.test(p.effective_when)) own.push(", "  if (false) own.push(", T, "CA-09 AEGIS says when the result"],
  ["A number in words, or in Arabic figures, counts", CC, "const COUNTED = /\\p{Nd}|", "const COUNTED = /[0-9]/u; const NOT_USED = /\\p{Nd}|", T, "CA-09 a result with a number"],
  ["A point about an action the plan does not have is dropped", CC, "        if (action) points.push(fromClaude(actionName(r, action), text, recordHref(r, \"actions\")));", "        points.push(fromClaude(action ? actionName(r, action) : `C${no}`, text, recordHref(r, \"actions\")));", T, "CA-09 AEGIS says when the result"],
  ["No person's name is sent", CC, "].filter(Boolean).join(\"\\n\\n\"), knownNames(db));", "].filter(Boolean).join(\"\\n\\n\") + ` Owner: ${r.owner}`, []);", T, "CA-09 AEGIS says when the result"],
  ["Only its owner and Quality check the plan", CC, "  if (!(runs(user, r) || isQuality(user))) throw", "  if (false) throw", T, "CA-09 a result with a number"],
  ["Only while it is planned or waits for approval", CC, "  if (r.state !== \"plan\" && r.state !== \"approval\") throw", "  if (false) throw", T, "CA-09 a result with a number"],
  // GEN-09
  ["Only records the person may open are sent", SM, "AND r.opened_on >= ? AND ${seen.sql}", "AND r.opened_on >= ? AND (1 = 1 OR ${seen.sql})", T, "GEN-09 only records the person may open"],
  ["A number AEGIS did not send is dropped", SM, "      const hit = byNumber.get(clip(s?.number, 30).toUpperCase());", "      const hit = byNumber.get(clip(s?.number, 30).toUpperCase()) ?? { number: clip(s?.number, 30), title: \"\", kind: \"capa\" };", T, "GEN-09 only records the person may open"],
  ["Only records of the last 24 months are looked at", SM, "addMonths(today, -MONTHS), ...seen.args", "\"0000-01-01\", ...seen.args", T, "GEN-09 only its owner and Quality ask"],
  ["A complaint's description is never sent", SM, "CASE WHEN r.kind = 'complaint' THEN '' ELSE r.details END AS details", "r.details", T, "GEN-09 a complaint is sent"],
  ["Only its owner and Quality look", SM, "  if (!runs(user, r)) throw", "  if (false) throw", T, "GEN-09 only its owner and Quality ask"],
];
const dry = process.argv.includes("--dry");
let bad = 0;
for (const [name, file, from, to, test, filter] of B) {
  const was = readFileSync(file, "utf8");
  const text = was.replace(/\r\n/g, "\n");
  if (text.split(from).length !== 2) { console.log(`?? ${name}: not found once`); bad++; continue; }
  if (dry) continue;
  writeFileSync(file, text.replace(from, () => to));
  const r = spawnSync("node", ["node_modules/vitest/vitest.mjs", "run", test, "-t", filter], { encoding: "utf8" });
  writeFileSync(file, was);
  const out = (r.stdout + r.stderr).replace(/\x1b\[[0-9;]*m/g, "");
  const m = out.match(/Tests\s+(.*)/);
  const failed = /Tests\s+\d+ failed/.test(out); // a test ran and failed; one that could not start proves nothing
  if (!failed) bad++;
  console.log(`${failed ? "OK  " : "MISS"} ${name}: ${m ? m[1] : "no summary"}`);
}
console.log(dry ? (bad ? `${bad} not found once` : `all ${B.length} places found once`) : bad ? `${bad} not proven` : `every fix proven (${B.length})`);
