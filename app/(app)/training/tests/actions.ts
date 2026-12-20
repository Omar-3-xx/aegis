"use server";

import { redirect } from "next/navigation";
import { markAttempt, recordRetraining, startAttempt, withdrawCertificate } from "@/lib/training-attempts";
import { approveTest, removeQuestion, returnTest, saveQuestion, sendTest, stopTest, writeTest, type QuestionInput } from "@/lib/training-tests";
import { act, id, text, type ActState } from "@/server/act";
import { draftedWith } from "@/server/drafted";

const PAGES = ["/training", "/training/tests", "/training/tests/[id]", "/training/test/[trainingId]", "/training/record/[hrId]", "/"];

export async function writeTestAction(_: ActState, form: FormData): Promise<ActState> {
  return act(PAGES, (store, user) => {
    const issue = text(form, "issue");
    const made = writeTest(store, user, issue === "induction" ? null : id(form, "issue"));
    redirect(`/training/tests/${made}`);
  });
}

function questionOf(form: FormData): QuestionInput {
  const right = new Set(form.getAll("right").map(Number));
  return {
    text: text(form, "text"),
    place: text(form, "place"),
    many: text(form, "many") === "1",
    answers: form.getAll("answer").map((value, i) => ({ text: typeof value === "string" ? value : "", right: right.has(i) })),
  };
}

export async function saveQuestionAction(testId: number, questionId: number | null, _: ActState, form: FormData): Promise<ActState> {
  return act(PAGES, (store, user) => {
    saveQuestion(store, user, testId, questionId, questionOf(form), draftedWith(form, "question"));
    return questionId ? "Question saved." : "Question added. Write the next one.";
  });
}

export async function removeQuestionAction(questionId: number, _state: ActState, _form: FormData): Promise<ActState> {
  return act(PAGES, (store, user) => {
    removeQuestion(store, user, questionId);
    return "Question taken out.";
  });
}

export async function sendTestAction(testId: number, _: ActState, form: FormData): Promise<ActState> {
  return act(PAGES, (store, user) => {
    sendTest(store, user, testId, Number(text(form, "ask")), text(form, "note"));
    return "Sent for approval.";
  });
}

export async function returnTestAction(testId: number, _: ActState, form: FormData): Promise<ActState> {
  return act(PAGES, (store, user) => {
    returnTest(store, user, testId, text(form, "reason"));
    return "Returned to its writer.";
  });
}

export async function approveTestAction(testId: number, _: ActState, form: FormData): Promise<ActState> {
  return act(PAGES, async (store, user) => {
    await approveTest(store, user, testId, text(form, "password"));
    return "Signed and approved. The test is in use from now.";
  });
}

export async function stopTestAction(testId: number, _: ActState, form: FormData): Promise<ActState> {
  return act(PAGES, (store, user) => {
    stopTest(store, user, testId, text(form, "reason"));
    return "Done. It stays on record.";
  });
}

export async function startTestAction(trainingId: number, _state: ActState, _form: FormData): Promise<ActState> {
  return act(PAGES, (store, user) => {
    startAttempt(store, user, trainingId);
    return "The test is open.";
  });
}

export async function markTestAction(attemptId: number, _: ActState, form: FormData): Promise<ActState> {
  return act(PAGES, (store, user) => {
    const chosen = new Map<number, number[]>();
    for (const [name, value] of form.entries()) {
      const question = /^q(\d+)$/.exec(name)?.[1];
      if (question) chosen.set(Number(question), [...(chosen.get(Number(question)) ?? []), Number(value)]);
    }
    const marked = markAttempt(store, user, attemptId, chosen);
    return marked.passed ? `Passed with ${marked.score}%.` : `Not passed: ${marked.score}%.`;
  });
}

export async function retrainingAction(attemptId: number, _: ActState, form: FormData): Promise<ActState> {
  return act(PAGES, (store, user) => {
    const { name, next } = recordRetraining(store, user, attemptId, { givenOn: text(form, "givenOn"), trainer: text(form, "trainer"), covered: text(form, "covered"), raisedOn: text(form, "raisedOn") });
    return `Recorded. Attempt ${next} is open for ${name}.`;
  });
}

export async function withdrawCertificateAction(number: string, _: ActState, form: FormData): Promise<ActState> {
  return act([...PAGES, "/training/certificates", "/training/certificate/[number]"], (store, user) => {
    withdrawCertificate(store, user, number, text(form, "reason"));
    return "Withdrawn. The certificate stays on record, marked as withdrawn.";
  });
}
