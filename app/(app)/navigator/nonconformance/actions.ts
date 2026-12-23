"use server";

import { signed } from "@/lib/signature";
import { redirect } from "next/navigation";
import { recordEvent } from "@/lib/audit";
import { INVESTIGATION_KEYS, PAPER, STOCK_ROWS } from "@/lib/nonconformance";
import {
  assessReport, closeReport, coverByCapa, dispose, editReport, finishInvestigation, openReport, recordStep, saveInvestigation, saveStock, strikeStep, withdrawReport,
} from "@/lib/nonconformance-work";
import { keepReportedFrom, recordFor } from "@/lib/quality-record";
import { tx } from "@/lib/store/db";
import { actorOf } from "@/lib/users";
import { act, id, text, type ActState } from "@/server/act";
import { draftedWith } from "@/server/drafted";
import { documentOf, sourceOf } from "@/server/attach";
import { currentUser, db } from "@/server/context";
import { hrefOf } from "@/server/record-form";

/** Every form of a non-conformance report (RL-09 to RL-12). Each calls one rule, which checks the person, the stage and the time again. */
const HERE = ["/navigator/nonconformance", "/navigator/release"];


const factsInput = (form: FormData) => ({
  title: text(form, "title"), stage: text(form, "stage"), product: text(form, "product"), strength: text(form, "strength"), maker: text(form, "maker"), failed: text(form, "failed"), against: text(form, "against"),
  placed: text(form, "placed"), releaseNumber: text(form, "releaseNumber"), links: text(form, "links"), ownRef: text(form, "ownRef"), foundAt: text(form, "foundAt"),
});
const stockRow = (form: FormData, n = "") => ({ batch: text(form, `batch${n}`), quantity: text(form, `quantity${n}`), unit: text(form, `unit${n}`), expiry: text(form, `expiry${n}`) });

export async function openReportAction(_: ActState, form: FormData): Promise<ActState> {
  return act(HERE, async (store, user) => {
    // An empty row of the form is left out.
    const stock = Array.from({ length: STOCK_ROWS }, (__, n) => stockRow(form, `_${n}`)).filter((s) => s.batch || s.quantity);
    // GEN-08: the file it was reported from is kept with it, in the same change.
    const source = await sourceOf(store, user, form);
    const record = tx(store, () => {
      const made = openReport(store, user, { ...factsInput(form), ownerId: id(form, "owner"), number: text(form, "number"), issueId: id(form, "issue") || null, stock });
      if (source) keepReportedFrom(store, user, made, source.doc, source.filledWith);
      return made;
    });
    redirect(hrefOf(store, record));
  });
}

export async function editReportAction(record: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    editReport(store, user, record, factsInput(form), text(form, "reason"));
    redirect(hrefOf(store, record, "report"));
  });
}

export async function stockAction(record: number, line: number | null, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    saveStock(store, user, record, line, stockRow(form), text(form, "reason"));
    return line ? "The line is corrected." : "The batch is added to the stock set apart.";
  });
}

export async function assessAction(record: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    assessReport(store, user, record, { risk: text(form, "risk"), others: text(form, "others"), othersHeld: text(form, "othersHeld"), told: text(form, "told") });
    return "It is assessed. It is now investigated in proportion to its risk.";
  });
}

export async function reportStepAction(record: number, kind: string, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, async (store, user) => {
    recordStep(store, user, record, {
      kind, at: text(form, "at"), ref: text(form, "ref"), detail: text(form, "detail"), document: await documentOf(store, form),
      quantities: Object.fromEntries([...form.keys()].filter((k) => k.startsWith("carried_")).map((k) => [Number(k.slice(8)), text(form, k)])),
    });
    return "The step is recorded, with its time.";
  });
}

export async function strikeReportAction(record: number, event: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    strikeStep(store, user, record, event, text(form, "reason"));
    return "The step is struck out. It stays in the record.";
  });
}

export async function investigationAction(record: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    saveInvestigation(store, user, record, Object.fromEntries(INVESTIGATION_KEYS.map((k) => [k, text(form, `i_${k}`)])));
    return "The investigation is saved.";
  });
}

export async function finishInvestigationAction(record: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, async (store, user) => {
    finishInvestigation(store, user, record, { at: text(form, "at"), document: await documentOf(store, form) });
    return "The investigation is finished and locked. A Quality Approver now decides what happens to the stock.";
  });
}

export async function coverAction(record: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    coverByCapa(store, user, record, text(form, "capa"), text(form, "reason"));
    return "Recorded, in the report and in the CAPA.";
  });
}

export async function disposeAction(record: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, async (store, user) => {
    await signed(store, user, text(form, "password"), () => dispose(store, user, record, { disposition: text(form, "disposition"), reason: text(form, "reason"), at: text(form, "at") }));
    return "The disposition is recorded. The store now carries it out.";
  });
}

export async function closeReportAction(record: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, async (store, user) => {
    await signed(store, user, text(form, "password"), () => closeReport(store, user, record, text(form, "conclusion"), undefined, draftedWith(form, "conclusion")));
    return "The report is closed.";
  });
}

export async function withdrawReportAction(record: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    withdrawReport(store, user, record, text(form, "reason"));
    return "It is withdrawn, and stays in the register.";
  });
}

/** A form on paper leaves AEGIS, so each printing is recorded. */
export async function recordReportPrint(record: number) {
  const user = await currentUser();
  if (!user) return;
  const r = recordFor(db(), user, "nonconformance", record);
  recordEvent(db(), actorOf(user), { action: "Non-conformance report printed", entity: "nonconformance", ref: r.number, summary: `${user.name} printed the ${PAPER.name} of ${r.number}.` });
}
