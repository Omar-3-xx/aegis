import { whatIsReadTogether } from "../src/lib/review-round.ts";
import { globSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { attachDraftFile, createDocument, reviewsOf, recordReview, sendForReview } from "../src/lib/documents.ts";
import { homeFor, qualityLists, startsFor, verbOf } from "../src/lib/home.ts";
import { HOW_TO, howToFor } from "../src/lib/how-to.ts";
import { saveIssueType } from "../src/lib/issue-setup.ts";
import { additionalModules, menuFor, screensFor } from "../src/lib/screens.ts";
import { addReminder, todoFor } from "../src/lib/todo.ts";
import { addToMatrix } from "../src/lib/training.ts";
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
    const quality = (u: World["rep"]) => startsFor(w.db, u).quality.map((s) => s.name);
    const kind = (name: string, raisedBy: "everyone" | "quality") =>
      saveIssueType(w.db, w.approver, null, { ...TYPE, name, raisedBy, handlerId: w.controller.id }, "Set up for AEGIS.");
    expect([quality(w.rep), quality(w.controller)]).toEqual([["Report a complaint", "Report a non-conformance", "Report a deviation", "Propose a change"], ["Report a complaint", "Report a non-conformance", "Report a deviation", "Propose a change", "Open a CAPA", "Start a recall", "Receive a batch"]]);
    expect([startsFor(w.db, w.rep).documents.length, startsFor(w.db, w.controller).documents.length]).toEqual([0, 1]);
    kind("Inspection observation", "quality");
    expect([quality(w.rep)[0], quality(w.controller)[0]]).toEqual(["Report a complaint", "Report a problem"]);
    kind("Supplier problem", "everyone");
    expect(quality(w.rep)).toEqual(["Report a problem", "Report a complaint", "Report a non-conformance", "Report a deviation", "Propose a change"]);
  });

  it("GEN-06 setting up the Issue Manager is never offered on Home, even to Quality with no kind of problem in use", async () => {
    const w = await makeWorld();
    for (const u of [w.rep, w.reviewer, w.controller, w.approver, w.admin]) {
      const starts = [...startsFor(w.db, u).quality, ...startsFor(w.db, u).documents];
      expect(starts.filter((s) => s.href.startsWith("/navigator/issues/admin")), u.name).toEqual([]);
    }
  });
});

describe("GEN-06 the Quality page", () => {
  it("GEN-06 the Quality page lists the eight logs of Quality, and the Issue Manager is not one of them", async () => {
    const w = await makeWorld();
    for (const u of [w.rep, w.controller, w.approver, w.admin]) {
      const lists = qualityLists(w.db, u);
      expect(lists.map((l) => l.name), u.name).toEqual(["Complaints", "Deviations", "CAPA", "Changes", "Recalls", "Audits", "Batch releases", "Non-conformance"]);
      expect(lists.filter((l) => l.href.startsWith("/navigator/issues")), u.name).toEqual([]);
      const quality = menuFor(u).main.find((l) => l.label === "Quality");
      expect(quality?.owns?.some((p) => p.startsWith("/navigator/issues")), u.name).toBe(false);
    }
  });
});
describe("NV-01 My Additional Modules", () => {
  it("NV-01 the seven logs of Quality are listed, and the Issue Manager is not", async () => {
    const w = await makeWorld();
    for (const u of [w.rep, w.reviewer, w.controller, w.approver, w.admin]) {
      const mods = additionalModules(u);
      expect(mods.slice(0, 7).map((m) => m.label), u.name).toEqual(["CAPA", "Change Control", "Complaints", "Recall", "Internal Audit", "Batch Release", "Deviations"]);
      expect(mods.filter((m) => m.href.startsWith("/navigator/issues")), u.name).toEqual([]);
      expect(new Set(mods.map((m) => m.href)).size, u.name).toBe(mods.length);
    }
  });

  it("NV-01 no screen outside the Issue Manager sends anyone to raise an issue there, and the Navigator lists its modules from additionalModules", () => {
    const pages = globSync("app/**/*.tsx").filter((f) => !f.replace(/\\/g, "/").includes("navigator/issues/"));
    expect(pages.filter((f) => readFileSync(f, "utf8").includes("/navigator/issues/new"))).toEqual([]);
    expect(readFileSync("app/(app)/navigator/layout.tsx", "utf8")).toContain("const screens = additionalModules(user);");
  });
});
describe("GEN-06 the menu", () => {
  it("GEN-06 NV-01 AC-07 four everyday screens for everyone, and every other screen a person may open once, under More", async () => {
    const w = await makeWorld();
    for (const u of [w.rep, w.reviewer, w.controller, w.approver, w.admin]) {
      const { main, more } = menuFor(u);
      expect(main.map((l) => l.label), u.name).toEqual(["Home", "Documents", "Training", "Quality"]);
      const links = [...main, ...more].map((l) => l.href);
      expect(new Set(links).size, u.name).toBe(links.length);
      expect(links.filter((l) => l !== "/quality" && l !== "/how-to").sort(), u.name).toEqual(screensFor(u).map((s) => s.href).sort());
    }
    expect(menuFor(w.rep).more.map((l) => l.label)).toEqual(["How to", "Backup"]);
    expect(menuFor(w.controller).more.map((l) => l.label)).toContain("Document Navigator");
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
        expect(quoted(s.ar), s.en).toEqual(quoted(s.en));
        for (const word of quoted(s.en)) expect(screens.includes(word), word).toBe(true);
      }
    }
  });

  it("GEN-06 AC-07 a person is shown the tasks of their role", async () => {
    const w = await makeWorld();
    const ids = (u: World["rep"]) => howToFor(u).map((h) => h.id);
    expect(ids(w.rep)).toEqual(["read", "find", "my-copy", "problem", "complaint", "nonconformance", "deviation", "audit", "change"]);
    expect(ids(w.reviewer)).toEqual(["review", "read", "find", "my-copy", "problem", "complaint", "nonconformance", "deviation", "audit", "change"]);
    expect(ids(w.controller)).toEqual(HOW_TO.map((h) => h.id));
    expect(howToFor(w.rep, false).map((h) => h.id)).toEqual(["read", "find", "my-copy", "complaint", "nonconformance", "deviation", "audit", "change"]);
  });
});
