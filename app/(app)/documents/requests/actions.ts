"use server";

import { revalidatePath } from "next/cache";
import { arabicOf } from "@/lib/arabic";
import { AegisError, recordEvent } from "@/lib/audit";
import { publicMessage } from "@/lib/errors";
import { titlesOf } from "@/lib/pack";
import { signed } from "@/lib/signature";
import { ask, askAtReview, answerPeriodic, decideRequest, requestByNumber, seesRequest, signedHere, startRequest, withdrawRequest, type Paper } from "@/lib/sop-requests";
import type { Db } from "@/lib/store/db";
import { actorOf } from "@/lib/users";
import { act, id, text, upload, type ActState } from "@/server/act";
import { currentUser, db } from "@/server/context";
import { keepUpload } from "@/server/files";
import { langOf } from "@/server/lang";

/** Every form of a request for an SOP (DC-44 to DC-48). Each calls one rule, which checks the person again. */
export type AskState = { kind: "sent"; number: string } | { kind: "error"; message: string } | { kind: "signin" };
const HERE = ["/documents/requests", "/documents/requests/[number]", "/documents/[code]", "/documents", "/"];

export async function askAction(form: FormData): Promise<AskState> {
  const user = await currentUser();
  if (!user) return { kind: "signin" };
  try {
    const many = (name: string) => form.getAll(name).filter((v): v is string => typeof v === "string");
    const made = ask(db(), user, {
      kind: text(form, "kind"), title: text(form, "title"), code: text(form, "code"), why: text(form, "why"), who: many("who"), soon: text(form, "soon"), none: text(form, "none") === "1", shown: many("shown"),
    });
    revalidatePath("/", "layout");
    return { kind: "sent", number: made.number };
  } catch (error) {
    const message = publicMessage(error);
    return { kind: "error", message: (await langOf(user)) === "ar" ? (arabicOf(message) ?? message) : message };
  }
}

const paperOf = async (store: Db, form: FormData): Promise<Paper | null> => {
  const scan = upload(form, "scan");
  return scan ? { signedOn: text(form, "signedOn"), scan: await keepUpload(store, scan, "pdf-or-image") } : null;
};
const need = (store: Db, number: string) => requestByNumber(store, number)?.id ?? 0;

export async function decideRequestAction(number: string, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, async (store, user) => {
    // A form nobody answered for is left out, so the rule asks about it: it never goes in silence.
    const forms = Object.fromEntries([...form].filter(([name, value]) => name.startsWith("form:") && value !== "").map(([name, value]) => [name.slice(5), value === "goes" ? "" : String(value)]));
    const input = { yes: text(form, "yes") === "yes", reason: text(form, "reason"), paper: await paperOf(store, form), approverId: id(form, "approver") || undefined, forms };
    const work = () => decideRequest(store, user, need(store, number), input);
    const r = signedHere(store) ? await signed(store, user, text(form, "password"), work) : work();
    return !input.yes ? (r.asked_by === user.id ? "Recorded." : `Recorded. ${r.asker} reads your reason.`) : r.kind === "cancel" ? `${r.code} is cancelled. Its code is retired and will never be given again.` : "Recorded. Document Control starts it.";
  });
}

export async function startRequestAction(number: string, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, async (store, user) => {
    const made = startRequest(store, user, need(store, number), {
      title: text(form, "title"), department: text(form, "department"), owner: text(form, "owner"), retention: text(form, "retention"), authorId: id(form, "author"), forms: titlesOf(text(form, "forms")), line: text(form, "line"),
      paper: await paperOf(store, form),
    });
    const issue = `${made.request.issue_code} issue ${String(made.issue.issue_no).padStart(2, "0")}`;
    return made.added ? `It is one more reason for ${issue}, which ${made.request.author} is writing.${made.lined ? "" : " Its line in the change history has no room for it: shorten that line there."}` : `${issue} is open. ${made.request.author} has it to write.`;
  });
}

export async function withdrawRequestAction(number: string, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    withdrawRequest(store, user, need(store, number), text(form, "reason"));
    return "The request is withdrawn.";
  });
}

/** DC-48: what the owner of the work says at the review of its document. */
export async function answerPeriodicAction(issueId: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => {
    const said = text(form, "still");
    if (said !== "yes" && said !== "no") throw new AegisError("Choose one of the two answers.");
    const made = answerPeriodic(store, user, issueId, said === "yes", text(form, "note"));
    return made ? `Recorded. ${made.number} asks for its new issue.` : "Recorded. A Quality Approver signs the review.";
  });
}

export async function askAtReviewAction(issueId: number, _: ActState, form: FormData): Promise<ActState> {
  return act(HERE, (store, user) => `${askAtReview(store, user, issueId, text(form, "why")).number} asks for its new issue. Decide it on its page, and Document Control starts it.`);
}

/** AT-01: a printed form is recorded like any other print. */
export async function recordRequestPrint(number: string) {
  const user = await currentUser();
  const r = user && requestByNumber(db(), number);
  if (r && seesRequest(db(), user, r)) recordEvent(db(), actorOf(user), { action: "Form printed", entity: "request", ref: r.number, summary: `${user.name} printed QAS001-F01 of ${r.number}.` });
}
