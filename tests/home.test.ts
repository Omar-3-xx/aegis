import { whatIsReadTogether } from "../src/lib/review-round.ts";
import { existsSync, globSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { attachDraftFile, createDocument, reviewsOf, recordReview, sendForReview } from "../src/lib/documents.ts";
import { proposeChange, withdrawChange } from "../src/lib/change-control.ts";
import { homeFor, onTheRoad, qualityLists, reportedBy, startsFor, verbOf } from "../src/lib/home.ts";
import { HOW_TO, howToFor } from "../src/lib/how-to.ts";
import { saveIssueType } from "../src/lib/issue-setup.ts";
import { placeOf } from "../src/lib/places.ts";
import { administrationOf, alsoHere, LOGS, placesFor, readingOf, screensFor } from "../src/lib/screens.ts";
import { addDays } from "../src/lib/time.ts";
import { addReminder, todoFor } from "../src/lib/todo.ts";
import { addToMatrix } from "../src/lib/training.ts";
import { can } from "../src/lib/users.ts";
import { effectiveDocument, makeWorld, storePdf, TODAY, type World } from "./helpers.ts";

describe("GEN-06 Home", () => {
  const now = (w: World, u: World["rep"], day = TODAY) => homeFor(w.db, u, day).now.map((t) => [t.key.split(":")[0], t.verb]);

  it("GEN-06 NV-05 each step of an SOP waits on one person's Home, with the word that says what its button does", async () => {
    const w = await makeWorld();
    const { issue } = createDocument(w.db, w.controller, { type: "SOP", department: "QA", title: "Control of SOPs", processOwner: "QA", retention: "standard", authorId: w.author.id, requestRef: "R-1" });
    expect([now(w, w.author), now(w, w.controller)]).toEqual([[["draft", "Write"]], []]);
    expect(homeFor(w.db, w.controller, TODAY).waiting.map((t) => t.key)).toEqual([`await-draft:${issue.id}`]);
    attachDraftFile(w.db, w.author, issue.id, storePdf(w, "draft"));
    expect([now(w, w.author), now(w, w.controller)]).toEqual([[], [["send", "Send"]]]);
    sendForReview(w.db, w.controller, issue.id, [w.reviewer.id], TODAY);
    expect([now(w, w.reviewer), now(w, w.controller)]).toEqual([[["review", "Review"]], []]);
    recordReview(w.db, w.reviewer, reviewsOf(w.db, issue.id)[0].id, "no_comments", "", whatIsReadTogether(w.db, issue.id));
    expect([now(w, w.reviewer), now(w, w.controller)]).toEqual([[], [["approve", "Sign and scan"]]]);
  });

  it("GEN-06 NV-05 Home leaves out nothing of the To Do list, and puts the late and the soonest first", async () => {
    const w = await makeWorld();
    const { document } = effectiveDocument(w);
    addToMatrix(w.db, w.approver, "Medical Representative", document.id, "Needed for the job.", TODAY);
    addReminder(w.db, w.rep, "Ask about QAS001", "", "2026-12-15", TODAY);
    addReminder(w.db, w.rep, "Call the printer", "", "2027-06-01", TODAY);
    expect(now(w, w.rep)).toEqual([["training", "Read and sign"]]);
    expect(now(w, w.rep, "2026-12-15").map(([k]) => k)).toEqual(["reminder", "training"]);
    const day = "2027-05-01";
    const lists = homeFor(w.db, w.rep, day);
    expect(lists.now[0].urgent).toBe(true);
    const later = todoFor(w.db, w.rep, day).filter((i) => i.group === "reminders" && i.due! > day);
    expect([...lists.now, ...lists.waiting, ...lists.news, ...later].map((i) => i.key).sort()).toEqual(todoFor(w.db, w.rep, day).map((i) => i.key).sort());
    expect(later.map((i) => i.title)).toEqual(["Call the printer"]);
  });

  it("GEN-06 a person reads what became of what they reported, with who has it now, and for a month after it ends", async () => {
    const w = await makeWorld();
    const said = (u: World["rep"], day = TODAY) => reportedBy(w.db, u, day).map((r) => [r.title, r.who, r.open]);
    const propose = (title: string, by: World["rep"]) => proposeChange(w.db, by, {
      title, details: "The store keeper ticks each line on a tablet.", touches: "The delivery note", department: "SA", site: "", ownRef: "", ownerId: w.dm.id, issueId: null,
      type: "process", todayIs: "Each line is ticked on paper.", reason: "Paper notes are lost.", external: false, wantedOn: "", number: "",
    }, TODAY);
    const id = propose("Notes on a tablet", w.rep);
    propose("A second store key", w.rep2);
    expect(said(w.rep)).toEqual([["Notes on a tablet", w.dm.name, true]]);
    // Whoever follows it did not report it: it is in their work, not here.
    expect(said(w.dm)).toEqual([]);
    withdrawChange(w.db, w.rep, id, "The tablets are not coming.", TODAY);
    expect(said(w.rep)).toEqual([["Notes on a tablet", w.dm.name, false]]);
    expect([said(w.rep, addDays(TODAY, 30)).length, said(w.rep, addDays(TODAY, 31)).length]).toEqual([1, 0]);
  });

  it("GEN-06 DC-32 whoever runs the documents reads at which station each one stands and with whom, and nobody else does", async () => {
    const w = await makeWorld();
    const { issue } = createDocument(w.db, w.controller, { type: "SOP", department: "QA", title: "Control of SOPs", processOwner: "QA", retention: "standard", authorId: w.author.id, requestRef: "R-1" });
    const at = () => onTheRoad(w.db, w.controller, TODAY).map((r) => [r.at, r.who]);
    expect(at()).toEqual([[0, w.author.name]]);
    attachDraftFile(w.db, w.author, issue.id, storePdf(w, "draft"));
    sendForReview(w.db, w.controller, issue.id, [w.reviewer.id], TODAY);
    expect(at()).toEqual([[1, w.reviewer.name]]);
    recordReview(w.db, w.reviewer, reviewsOf(w.db, issue.id)[0].id, "no_comments", "", whatIsReadTogether(w.db, issue.id));
    expect(at().map(([n]) => n)).toEqual([2]);
    for (const u of [w.rep, w.author, w.reviewer, w.approver, w.inspector]) expect(onTheRoad(w.db, u, TODAY), u.name).toEqual([]);
  });

  it("GEN-06 the button of a training item follows its step", () => {
    const verb = (detail: string) => verbOf({ key: "training:1", detail });
    expect(["Read it and confirm", "Read it, then take its test", "Take its test", "Go on with its test", "Test passed. Sign that you have read and understood it", "Training to complete"].map(verb))
      .toEqual(["Read and sign", "Take the test", "Take the test", "Go on with the test", "Sign", "Open"]);
  });
});

const TYPE = { about: "", targetDays: 30, followDays: 7, priority: "medium", pathId: null, autoStart: false, company: "optional", clears: "approver", lockCleared: false };

describe("GEN-06 what a person may start", () => {
  it("GEN-06 IM-01 AC-07 a problem is offered only once Quality has set up a kind of problem the person may raise", async () => {
    const w = await makeWorld();
    const names = (u: World["rep"]) => startsFor(w.db, u).report.map((s) => s.name);
    const kind = (name: string, raisedBy: "everyone" | "quality") =>
      saveIssueType(w.db, w.approver, null, { ...TYPE, name, raisedBy, handlerId: w.controller.id }, "Set up for AEGIS.");
    const LOGS_OF_ALL = ["Report a complaint", "Report a non-conformance", "Report a deviation", "Propose a change"];
    for (const u of [w.rep, w.controller]) expect(names(u), u.name).toEqual(LOGS_OF_ALL);
    // What Quality opens itself, and a new document, are for whoever may start them.
    expect([w.rep, w.controller].map((u) => startsFor(w.db, u).quality.map((s) => s.name))).toEqual([[], ["Open a CAPA", "Start a recall", "Receive a batch"]]);
    expect([w.rep, w.controller].map((u) => startsFor(w.db, u).documents.map((s) => s.name))).toEqual([[], ["Write a new SOP"]]);
    kind("Inspection observation", "quality");
    expect([names(w.rep)[0], names(w.controller)[0]]).toEqual(["Report a complaint", "Report a problem"]);
    kind("Supplier problem", "everyone");
    expect(names(w.rep)).toEqual(["Report a problem", ...LOGS_OF_ALL]);
    // The Inspector reads only, and reports nothing.
    expect(startsFor(w.db, w.inspector)).toEqual({ documents: [], report: [], quality: [] });
  });

  it("GEN-06 setting up the Issue Manager is never offered, even to Quality with no kind of problem in use", async () => {
    const w = await makeWorld();
    for (const u of [w.rep, w.reviewer, w.controller, w.approver, w.admin]) {
      const starts = Object.values(startsFor(w.db, u)).flat();
      expect(starts.filter((s) => s.href.startsWith("/navigator/issues/admin")), u.name).toEqual([]);
    }
  });
});

describe("GEN-06 the page of the logs", () => {
  it("GEN-06 IM-03 Records lists the eight logs of Quality, each with what is open in it, and the Issue Manager is not one of them", async () => {
    const w = await makeWorld();
    for (const u of [w.rep, w.controller, w.approver, w.admin]) {
      const lists = qualityLists(w.db, u);
      expect(lists.map((l) => l.name), u.name).toEqual(["Complaints", "Deviations", "CAPA", "Changes", "Recalls", "Audits", "Batch releases", "Non-conformance"]);
      expect(lists.filter((l) => l.href.startsWith("/navigator/issues")), u.name).toEqual([]);
      expect(new Set(lists.map((l) => l.href)).size, u.name).toBe(lists.length);
    }
    expect(placesFor(w.approver).find((p) => p.id === "records")!.owns).toEqual(expect.arrayContaining(LOGS.map((l) => l.href)));
  });

  it("NV-01 IM-03 no screen outside the Issue Manager sends anyone to raise an issue there", () => {
    const pages = globSync("app/**/*.tsx").filter((f) => !f.replace(/\\/g, "/").includes("navigator/issues/"));
    expect(pages.filter((f) => readFileSync(f, "utf8").includes("/navigator/issues/new"))).toEqual([]);
  });

  it("GEN-01 what runs in the browser never needs the host's own code, or AEGIS cannot be built", () => {
    const text = (f: string) => readFileSync(f, "utf8");
    /** The file a line of import names, and nothing for a package. An import of types only leaves no trace in the browser. */
    const needs = (f: string) => [...text(f).matchAll(/^(?:import|export)\s+(type\s+)?([^;"']*?\sfrom\s+)?["']([^"']+)["']/gm)]
      .filter(([, type, names]) => !type && !(names?.startsWith("{") && names.replace(/^\{|\}\s*from\s+$/g, "").split(",").every((n) => !n.trim() || n.trim().startsWith("type "))))
      .map(([, , , from]) => {
        const at = from.startsWith("@/") ? join("src", from.slice(2)) : from.startsWith(".") ? join(dirname(f), from) : null;
        return at ? [at, `${at}.ts`, `${at}.tsx`].find((x) => /\.tsx?$/.test(x) && existsSync(x)) ?? from : from;
      });
    const inBrowser = globSync("{app,src}/**/*.{ts,tsx}").filter((f) => /^["']use client["']/.test(text(f)));
    expect(inBrowser.length).toBeGreaterThan(10);
    const wrong: string[] = [];
    for (const start of inBrowser) {
      const seen = new Set([start]);
      for (const f of seen) {
        // A server action is called from the browser, never sent to it.
        if (/^["']use server["']/.test(text(f))) continue;
        for (const n of needs(f)) {
          if (n.startsWith("node:") || n === "server-only" || n === "next/headers") wrong.push(`${start} needs ${n} through ${f}`);
          else if (/\.tsx?$/.test(n) && existsSync(n)) seen.add(n);
        }
      }
    }
    expect(wrong).toEqual([]);
  });
});

describe("GEN-16 the places", () => {
  it("GEN-16 AC-07 each person has only the places that are their work, never more than five", async () => {
    const w = await makeWorld();
    const places = (u: World["rep"]) => placesFor(u).map((p) => p.label);
    for (const u of [w.rep, w.reviewer, w.author, w.dm, w.inspector]) expect(places(u), u.name).toEqual(["Home", "Documents"]);
    expect(places(w.approver)).toEqual(["Home", "Documents", "Records", "Training"]);
    for (const u of [w.controller, w.admin]) expect(places(u), u.name).toEqual(["Home", "Documents", "Records", "Training", "Administration"]);
    // An address belongs to the place that owns the longest part of it, and what belongs to none was opened from Home.
    const at = (u: World["rep"], path: string) => placeOf(placesFor(u), path);
    expect([at(w.controller, "/navigator/capa/CAPA-2026-001"), at(w.controller, "/navigator/search"), at(w.controller, "/navigator/tools/batch"), at(w.controller, "/people/4"), at(w.approver, "/people/4"), at(w.controller, "/navigator/to-do"), at(w.admin, "/navigator/capa"), at(w.rep, "/training"), at(w.rep, "/navigator/capa/CAPA-2026-001")])
      .toEqual(["records", "documents", "administration", "administration", "records", "home", "records", "home", "home"]);
  });

  it("GEN-16 NV-01 AC-07 every screen a person could open before is still one or two presses away, and nothing leads where they may not go", async () => {
    const w = await makeWorld();
    // What everyone finds under their own name at the top of the screen.
    const account = ["/training", "/quality", "/backup"];
    for (const u of [w.rep, w.reviewer, w.author, w.dm, w.approver, w.controller, w.admin, w.inspector]) {
      const own = screensFor(u).map((s) => s.href);
      const bar = placesFor(u);
      const has = (id: string) => bar.some((p) => p.id === id);
      // Administration for whoever runs the system, the foot of Records for the rest of Quality, and the Inspector's Home.
      const doors = (has("administration") ? administrationOf(u).flatMap((g) => g.doors) : has("records") ? alsoHere(u) : u.id === w.inspector.id ? readingOf(u) : []).map((d) => d.href);
      const shown = [...bar.map((p) => p.href), ...account, ...doors];
      expect(own.filter((href) => !shown.includes(href)), u.name).toEqual([]);
      // A door of a screen, or of a part of AEGIS, is offered only with the right to open it.
      const rights: [string, boolean][] = [
        ["/navigator/reports/in-progress", can(u, "readOpenIssues")], ["/navigator/reports/review-due", can(u, "readAllIssues")], ["/documents/copies", can(u, "readAllIssues")], ["/navigator/tools/batch", can(u, "manageDocuments")],
        ["/navigator/folder", can(u, "manageDocuments")], ["/navigator/tools/presets", can(u, "manageDocuments")], ["/navigator/tools/broadcasts", can(u, "broadcast")], ["/navigator/reports", can(u, "readEveryIssue")],
      ];
      expect(doors.filter((href) => !own.includes(href) && !rights.some(([to, may]) => to === href && may)), u.name).toEqual([]);
    }
  });

  it("GEN-16 the account leads each person to what is their own", () => {
    const page = readFileSync("app/(app)/account/page.tsx", "utf8");
    for (const href of ["/training", "/quality", "/backup", "/how-to"]) expect(page, href).toContain(`href: "${href}"`);
  });
});

describe("GEN-06 How to", () => {
  it("GEN-06 every word in «» is a word on a screen, and each step is in both languages", () => {
    const screens = globSync("{app,src}/**/*.{ts,tsx}").filter((f) => !f.includes("how-to.ts")).map((f) => readFileSync(f, "utf8")).join("\n");
    const quoted = (s: string) => [...s.matchAll(/«([^»]+)»/g)].map((m) => m[1]);
    expect(new Set(HOW_TO.map((h) => h.id)).size).toBe(HOW_TO.length);
    for (const h of HOW_TO) {
      expect(h.ar, h.id).toMatch(/[\u0600-\u06ff]/);
      for (const s of h.steps) {
        expect(s.ar, s.en).toMatch(/[\u0600-\u06ff]/);
        // «Read and sign|قراءة وتوقيع»: the same button, as it stands on the English page and on the Arabic one (GEN-16).
        const inArabic = quoted(s.ar).map((q) => q.split("|"));
        expect(inArabic.map(([en]) => en), s.en).toEqual(quoted(s.en));
        for (const word of [...quoted(s.en), ...inArabic.flatMap(([, ar]) => ar ?? [])]) expect(screens.includes(word), word).toBe(true);
      }
    }
  });

  it("GEN-06 AC-07 a person is shown the tasks of their role", async () => {
    const w = await makeWorld();
    const ids = (u: World["rep"]) => howToFor(u).map((h) => h.id);
    expect(ids(w.rep)).toEqual(["read", "not-mine", "find", "my-copy", "problem", "complaint", "nonconformance", "deviation", "audit", "change"]);
    expect(ids(w.reviewer)).toEqual(["review", "read", "not-mine", "find", "my-copy", "problem", "complaint", "nonconformance", "deviation", "audit", "change"]);
    expect(howToFor(w.controller, true, true).map((h) => h.id)).toEqual(HOW_TO.map((h) => h.id));
    // Whoever has a team is shown what is only for a team (TR-25); nobody else is.
    expect(howToFor(w.dm, true, true).filter((h) => h.team).map((h) => h.id)).toEqual(["leave"]);
    expect(ids(w.dm)).not.toContain("leave");
    expect(howToFor(w.rep, false).map((h) => h.id)).toEqual(["read", "not-mine", "find", "my-copy", "complaint", "nonconformance", "deviation", "audit", "change"]);
  });
});
