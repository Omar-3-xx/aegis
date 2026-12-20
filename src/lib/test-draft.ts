import { AegisError } from "./audit.ts";
import { aegis, askJson, clip, fromClaude, noteAsked, withClaude, type Advice, type Point } from "./claude-advice.ts";
import { draftClip, draftJson, needClaude, noteDrafting } from "./claude-draft.ts";
import { getIssue } from "./documents.ts";
import { issueWords, MAX_WORDS, placeIn, wordsText, type IssueWords } from "./issue-words.ts";
import type { Ask } from "./sop-reader.ts";
import type { Db } from "./store/db.ts";
import { checkedQuestion, getTest, LEAST_QUESTIONS, mayReadAnswers, questionsOf, subjectName, testName, type Answer, type Question, type QuestionInput, type Test } from "./training-tests.ts";
import { can, type User } from "./users.ts";

/**
 * TR-23: questions for a training test, drafted by Claude from the text of the issue it tests. Claude offers ten to
 * fifteen, each with where its answer is and its answers, the right ones marked. AEGIS keeps only those that pass its own
 * checks of a question (checkedQuestion) and whose place is a part the text has, and none the test already asks. Nothing
 * is added: Quality keeps, edits or drops each one, and whoever saves a question is its writer, so the rule that a test is
 * approved by someone who wrote none of it is unchanged (writersOf).
 *
 * TR-24: a test checked against its final text, and its questions against how people answer them. AEGIS names a
 * question whose place the final text no longer has, and one where more people chose the same wrong answer than the
 * right one; Claude says, for each question, when the text does not give its marked answer, or reads two ways. Only the
 * questions, their answers and the text are sent, never who answered.
 */

const ASK_FOR = { least: 10, most: 15 };
const QUESTION_RULES = `You draft questions for the training test of one document of Sato Pharma's quality management system, AEGIS. A person who has read the document takes the test; it shows whether they can do what the document says.

- Write ${ASK_FOR.least} to ${ASK_FOR.most} questions. Each asks about something the document itself says that a person must know or do: a step, its order, a limit, a time, who does it, what record is kept. Never about a heading, a code, a date of issue, or anything the document does not say.
- "place" is where the answer is, as the document names it: a section number (7.2 or 7.2.3) or a part by its name (5 Responsibilities, Appendix I). Use only places that are in the document.
- Give 3 or 4 answers, short and of a like length. Exactly one is right unless the question says "Choose all that apply", and then "many" is true. Wrong answers are plausible but plainly wrong by the document, never trick wording, never "all of the above" or "none of the above".
- Write in the document's own language and words. Never repeat a question of the list "already asked".`;

const QUESTION_SCHEMA = {
  type: "object",
  properties: {
    questions: {
      type: "array",
      items: {
        type: "object",
        properties: {
          text: { type: "string" }, place: { type: "string" }, many: { type: "boolean" },
          answers: { type: "array", items: { type: "object", properties: { text: { type: "string" }, right: { type: "boolean" } }, required: ["text", "right"], additionalProperties: false } },
        },
        required: ["text", "place", "many", "answers"],
        additionalProperties: false,
      },
    },
  },
  required: ["questions"],
  additionalProperties: false,
} as const;

export type Suggested = QuestionInput;
export type Suggestions = { questions: Suggested[]; notes: string[] };

function wordsOfTest(db: Db, test: Test): IssueWords {
  if (!test.issue_id) throw new AegisError("The induction has no document text to draft questions from. Write them yourself.");
  const words = issueWords(db, getIssue(db, test.issue_id)!);
  if (!words) throw new AegisError(`AEGIS does not have the words of ${subjectName(test)} yet: it is written in no part of AEGIS, and its PDF is a scan. Write the questions yourself.`);
  return words;
}

const cut = (w: IssueWords) => (!w.parts && w.plain.length >= MAX_WORDS ? ["Only the first part of a long document was read."] : []);

/** TR-23: Claude's questions for a draft test, those that pass AEGIS's own checks. */
export async function suggestQuestions(db: Db, user: User, testId: number, ask: Ask | null): Promise<Suggestions> {
  if (!can(user, "manageTraining")) throw new AegisError("Quality writes a test.");
  const test = getTest(db, testId);
  if (!test) throw new AegisError("Unknown test.");
  if (test.status !== "draft") throw new AegisError("Questions are drafted only while the test is a draft.");
  const words = wordsOfTest(db, test);
  const a = needClaude(ask);
  const have = questionsOf(db, test.id);
  noteDrafting(db, user, "training test", test.code ?? "Induction", `questions for ${testName(test)}`);
  const answer = await draftJson<{ questions?: { text?: string; place?: string; many?: boolean; answers?: { text?: string; right?: boolean }[] }[] }>(a, {
    system: QUESTION_RULES,
    schema: QUESTION_SCHEMA,
    content: [{ type: "text", text: `<document title="${subjectName(test)}: ${test.title}">\n${wordsText(words)}\n</document>\n\n<already_asked>\n${have.map((q) => `- ${q.text}`).join("\n") || "(none)"}\n</already_asked>` }],
  });
  const seen = new Set(have.map((q) => q.text.toLowerCase().trim()));
  const kept: Suggested[] = [];
  let failed = 0;
  let nowhere = 0;
  for (const x of (answer.questions ?? []).slice(0, ASK_FOR.most + 5)) {
    let q: QuestionInput;
    try {
      q = checkedQuestion({ text: draftClip(x?.text, 600), place: draftClip(x?.place, 120), many: !!x?.many, answers: (x?.answers ?? []).slice(0, 6).map((y) => ({ text: draftClip(y?.text, 300), right: !!y?.right })) });
    } catch {
      failed += 1;
      continue;
    }
    if (placeIn(q.place, words) === false) {
      nowhere += 1;
      continue;
    }
    const key = q.text.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    kept.push(q);
  }
  const notes = [
    ...cut(words),
    failed ? `${failed === 1 ? "One question" : `${failed} questions`} of Claude's did not pass AEGIS's own checks of a question and ${failed === 1 ? "is" : "are"} not shown.` : "",
    nowhere ? `${nowhere === 1 ? "One question" : `${nowhere} questions`} named a place the document does not have and ${nowhere === 1 ? "is" : "are"} not shown.` : "",
    kept.length && have.length + kept.length < LEAST_QUESTIONS ? `A test has at least ${LEAST_QUESTIONS} questions.` : "",
  ].filter(Boolean);
  return { questions: kept.slice(0, ASK_FOR.most), notes };
}

// ── TR-24 ──

const LETTERS = "ABCDEF";
/** Asked of at least this many people before how they answer says anything. */
export const LEAST_ANSWERED = 5;

/** For each question, how many people chose each answer, in the stored order of its answers (marked attempts only). */
export function answerCounts(db: Db, testId: number): Map<number, { asked: number; chose: number[] }> {
  const rows = db.prepare("SELECT given FROM tt_attempts WHERE test_id = ? AND marked_at IS NOT NULL AND given IS NOT NULL").all(testId) as { given: string }[];
  const out = new Map<number, { asked: number; chose: number[] }>();
  for (const r of rows) {
    for (const g of JSON.parse(r.given) as { q: number; chosen: number[] }[]) {
      const c = out.get(g.q) ?? { asked: 0, chose: [0, 0, 0, 0, 0, 0] };
      c.asked += 1;
      for (const i of g.chosen) if (i >= 0 && i < 6) c.chose[i] += 1;
      out.set(g.q, c);
    }
  }
  return out;
}

/** A question where one wrong answer drew more people than every right one, once enough people answered it. */
export function misleading(q: Question, c: { asked: number; chose: number[] } | undefined): { answer: number; n: number; asked: number } | null {
  if (!c || c.asked < LEAST_ANSWERED) return null;
  const right = Math.max(...q.answers.map((a, i) => (a.right ? c.chose[i] : 0)));
  let best = -1;
  q.answers.forEach((a, i) => {
    if (!a.right && c.chose[i] > right && (best < 0 || c.chose[i] > c.chose[best])) best = i;
  });
  return best < 0 ? null : { answer: best, n: c.chose[best], asked: c.asked };
}

const CHECK_RULES = `You check the questions of a training test of Sato Pharma's quality management system, AEGIS, against the final text of the document it tests. For each question you are given where its answer should be, its answers marked right or wrong, and sometimes how people answered it. You never rewrite a question and never decide: you point at a problem, and only at these.

- The place named does not hold the answer, or the text no longer says what the right answer says.
- An answer marked wrong is also right by the text, or the answer marked right is not quite what the text says.
- The question or the text reads two ways, so a careful reader could choose another answer: say which words do. When people mostly chose one wrong answer, say whether the text explains why.

Each point is one plain sentence. "question" is the question's number. Say nothing you are not sure of: a sound question gets no point.`;

const CHECK_SCHEMA = {
  type: "object",
  properties: { points: { type: "array", items: { type: "object", properties: { question: { type: "integer" }, text: { type: "string" } }, required: ["question", "text"], additionalProperties: false } } },
  required: ["points"],
  additionalProperties: false,
} as const;

const MAX_POINTS = 12;

/** TR-24: the check of a test waiting for approval or in use, for Quality and the approver, who may read its answers. */
export async function checkTest(db: Db, user: User, testId: number, ask: Ask | null, href = ""): Promise<Advice> {
  const test = getTest(db, testId);
  if (!test) throw new AegisError("Unknown test.");
  if (!(can(user, "manageTraining") || can(user, "approveQuality")) || !mayReadAnswers(db, user, test)) throw new AegisError("Only Quality, who may read the test's answers, checks it.");
  if (test.status !== "ready" && test.status !== "approved") throw new AegisError("A test is checked once it is sent for approval.");
  const words = wordsOfTest(db, test);
  const questions = questionsOf(db, test.id);
  const counts = answerCounts(db, test.id);
  const name = (i: number) => `Question ${i + 1}`;
  const own: Point[] = [];
  const often = new Map<number, ReturnType<typeof misleading>>();
  questions.forEach((q, i) => {
    if (placeIn(q.place, words) === false) own.push(aegis(name(i), `Its answer is said to be in ${q.place}, which the final text does not have.`, href));
    const m = misleading(q, counts.get(q.id));
    if (m) {
      often.set(i, m);
      own.push(aegis(name(i), `${m.n} of the ${m.asked} people who answered it chose ${LETTERS[m.answer]}, “${clip(q.answers[m.answer].text, 120)}”, which is marked wrong: more than chose the right answer.`, href));
    }
  });
  return withClaude(ask, own, async (a) => {
    noteAsked(db, user, "training test", test.code ?? "Induction", `the questions of ${testName(test)} against its final text`);
    const list = questions.map((q, i) => {
      const m = often.get(i);
      return `${name(i)}${q.many ? " (choose all that apply)" : ""}: ${q.text}\nWhere the answer is: ${q.place}\n${q.answers.map((x: Answer, j) => `${LETTERS[j]}. ${x.text} (${x.right ? "right" : "wrong"})`).join("\n")}${m ? `\nHow people answered: ${m.n} of ${m.asked} chose ${LETTERS[m.answer]}.` : ""}`;
    });
    const answer = await askJson<{ points?: { question?: number; text?: string }[] }>(a, {
      system: CHECK_RULES,
      schema: CHECK_SCHEMA,
      content: [{ type: "text", text: `<document title="${subjectName(test)}: ${test.title}">\n${wordsText(words)}\n</document>\n\n<questions>\n${list.join("\n\n")}\n</questions>` }],
    });
    const points: Point[] = [];
    for (const x of answer.points ?? []) {
      const n = Number(x?.question ?? 0);
      const text = clip(x?.text, 400);
      if (text && Number.isInteger(n) && n >= 1 && n <= questions.length) points.push(fromClaude(name(n - 1), text, href));
    }
    return points.slice(0, MAX_POINTS);
  });
}
