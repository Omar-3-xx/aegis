import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
// The short path of a complaint (CP-10): each part is broken on purpose, its test is run, the file is restored, and the test must FAIL.
const CP = "src/lib/complaint-path.ts", SS = "src/lib/store/small-path-schema.ts", RS = "src/lib/record-summary.ts", SO = "src/lib/report-sort.ts", UI = "src/ui/complaint-path-parts.tsx", PG = "app/(app)/navigator/complaints/[number]/page.tsx", RP = "app/(app)/report/[number]/page.tsx";
const CA = "src/lib/capa.ts", AP = "src/lib/audit-path.ts", MP = "src/lib/small-path.ts";
const K = "tests/capa.test.ts", A = "tests/audit-path.test.ts", M = "tests/small-path.test.ts";
const T = "tests/complaint-path.test.ts", G = "tests/record-page.test.ts", N = "tests/signature.test.ts";
const NOT_TOGETHER = "((_d, f) => f())(db, () => {";
const B = [
  ["1 the history that was read is not kept with the class", CP, "if (input.history.trim() && stepOpen(line, \"history\"))", "if (false)", T, "CP-10 AEGIS writes"],
  ["2 the history is written twice when it is classified again", CP, "if (input.history.trim() && stepOpen(line, \"history\"))", "if (input.history.trim())", T, "CP-10 AEGIS writes"],
  ["3 the class is kept though its history was refused", CP, "  tx(db, () => {\n    classify(", `  ${NOT_TOGETHER}\n    classify(`, T, "CP-10 a class that is refused"],
  ["4 AEGIS leaves out the records of the same batch", CP, "const [batch, product] = [said(\"batch\"), said(\"product\")];", "const [batch, product] = [\"\", said(\"product\")];", T, "CP-10 AEGIS writes"],
  ["5 AEGIS leaves out the records of the same medicine", CP, "const [batch, product] = [said(\"batch\"), said(\"product\")];", "const [batch, product] = [said(\"batch\"), \"\"];", T, "CP-10 AEGIS writes"],
  ["6 half of the findings stay when the end is refused", CP, "  tx(db, () => {\n    const { findings }", `  ${NOT_TOGETHER}\n    const { findings }`, T, "CP-10 every answer"],
  ["7 findings that were saved before cannot be finished", CP, "if (Object.keys({ ...findings, ...trimmed }).some((k) => (trimmed[k] ?? \"\") !== (findings[k as keyof typeof findings] ?? \"\"))) saveFindings", "if (true) saveFindings", T, "CP-10 answers that were saved"],
  ["8 an answer taken out of the form is finished as it was", CP, "Object.keys({ ...findings, ...trimmed }).some(", "Object.keys(trimmed).some(", T, "CP-10 answers that were saved"],
  ["9 it is decided though nobody said which CAPA", CP, "if (!Object.hasOwn(CAPA_HOW, capa.how)) throw new AegisError(", "if (!Object.hasOwn(CAPA_HOW, capa.how)) return { said: \"Decided.\" }; if (false) throw new AegisError(", T, "CP-10 a justified complaint"],
  ["10 the decision stays though its CAPA was refused", CP, "  return tx(db, () => {\n    decideComplaint(", `  return ${NOT_TOGETHER}\n    decideComplaint(`, T, "CP-10 a justified complaint"],
  ["11 the CAPA opens without the cause that was found", CP, "c.findings.cause ? `Root cause: ${c.findings.cause}` : \"\"", "\"\"", T, "CP-10 the CAPA opens"],
  ["12 the CAPA does not name the complaint as its source", CP, "sourceRef: line.number", "sourceRef: \"A complaint\"", T, "CP-10 the CAPA opens"],
  ["13 Quality is told that a CAPA is there when it is not", CP, "if (capa.how === \"later\") return { said: \"The decision is recorded. Quality opens its CAPA, and the complainant is answered.\" };", "if (capa.how === \"later\") capa = { ...capa, how: \"open\" };", T, "CP-10 an open CAPA may"],
  ["14 a complaint that is not justified is given a CAPA", CP, "if (!line.capaFor || line.capas.length || line.step(\"covered\"))", "if (line.capas.length || line.step(\"covered\"))", T, "CP-10 an open CAPA may"],
  ["15 the signature does not say that a CAPA was opened with it", CP, "    sign(\"complaint\", line.number, `decision on the complaint ${line.number}, and its CAPA`);\n", "", N, "CP-10 AC-12"],
  ["17 the result for the others is lost", CP, "if (shared.trim() && stepOpen(", "if (false && stepOpen(", T, "CP-10 both are written"],
  ["18 the others are said to be told though nobody wrote it", CP, "if (shared.trim() && stepOpen(", "if (stepOpen(", T, "CP-10 both are written"],
  ["19 the letter names who complained", RS, "[\"Found\", c.found],\n    k ?", "[\"Found\", `${c.found}, ${c.from_name}`],\n    k ?", T, "CP-10 the letter"],
  ["20 a number given before the complaint is opened acknowledges nothing", SO, "      acknowledge(db, p, id, now);\n", "", T, "CP-10 given before"],
  ["21 a number given afterwards acknowledges nothing", CP, "if (record?.kind === \"complaint\" && !earlier) acknowledge(", "if (false) acknowledge(", T, "CP-10 given after"],
  ["22 somebody else says that the number was given", CP, "if (p.by_id !== user.id) throw", "if (false) throw", T, "CP-10 given after"],
  ["23 the second number of one complaint acknowledges the first", CP, "record?.kind === \"complaint\" && !earlier", "record?.kind === \"complaint\"", T, "CP-10 a report kept with"],
  ["24 it is written a second time", CP, "if (!stepOpen(line, \"ack\") || !mayWriteStep(by, line, \"ack\")) return;", "if (!mayWriteStep(by, line, \"ack\")) return;", T, "CP-10 given after"],
  ["25 a person who left stops the sorting of their report", CP, "|| !mayWriteStep(by, line, \"ack\")) return;", ") return;", T, "CP-10 a person who left"],
  ["26 the store takes it from anybody", SS, "WHEN NEW.by_id IS NOT (SELECT by_id FROM reports WHERE id = NEW.report_id) OR EXISTS (SELECT 1 FROM report_handed", "WHEN EXISTS (SELECT 1 FROM report_handed", T, "CP-10 the store keeps"],
  ["27 the hour it was given is replaced", SS, " OR EXISTS (SELECT 1 FROM report_handed WHERE report_id = NEW.report_id)", "", T, "CP-10 the store keeps"],
  ["28 the hour it was given is changed or deleted", SS, "${kept(\"report_handed\", \"When the number of a report was given\")}\n", "", T, "CP-10 the store keeps"],
  ["29 a defect that came back hides the question of its CAPA", UI, "className={r.repeats.length ? undefined : \"unless-no\"}", "className=\"unless-no\"", G, "QR-01 CP-10 a complaint asks"],
  ["30 the page asks for the decision and not for its CAPA", PG, "{r.capas.length || r.step(\"covered\") ? null : <CapaChoice store={store} user={user} r={r} />}", "", G, "QR-01 CP-10 a complaint asks"],
  ["31 the history AEGIS found is not in the form of the class", PG, "value={historyFound(store, user, r)}", "value=\"\"", G, "QR-01 CP-10 a complaint asks"],
  ["16 everybody who reads the report is asked whether they gave its number", RP, "{mine && (state === \"waiting\" || state === \"looking\") ? (", "{(state === \"waiting\" || state === \"looking\") ? (", G, "CP-10 whoever sent"],
  ["32 a CAPA that was not shown is called a different problem", CA, "const unread = different === true ? [] : alike.filter((a) => !hidden.includes(a) && !(different && different.includes(a.number)));", "const unread: typeof alike = [];", K, "CA-02 a CAPA that looks like one"],
  ["33 the decision on a complaint says it of one nobody showed", CP, "psmfNote: false, different: capa.alike ?? [],", "psmfNote: false, different: true,", T, "CP-10 CA-02 a CAPA"],
  ["34 the decision on a deviation says it of one nobody showed", MP, "different: input.alike ?? [],", "different: true,", M, "DV-14 "],
  ["35 the acceptance of an answer says it of one nobody showed", AP, "different: alike,", "different: true,", A, "AU-15 CA-02"],
  ["36 an auditor reads the name of a CAPA they may not open", CA, "const hidden = typeof different === \"boolean\" ? [] : alike.filter((a) => !seenRecord(db, user, \"capa\", a.id));", "const hidden: typeof alike = [];", A, "AU-15 CA-02 is never named"],
  ["37 somebody who may not open the earlier ones is told that there is none", CP, "  if (!can(user, \"readEveryIssue\")) return \"\";\n", "", T, "CP-10 the other complaints"],
  ["38 the approver signs without the findings before them", PG, "<Facts items={[...FINDING_KEYS.map((k) => [FINDINGS[k], <Lines key={k}>{c.findings[k]}</Lines>] as [string, ReactNode])]} />", "", G, "QR-01 CP-10 a complaint asks"],
  ["39 the page does not show the CAPA that looks like it", UI, "      <Alike store={store} user={user} of={capaWords(r)} />\n", "", G, "QR-01 CP-10 a complaint asks"],
];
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
