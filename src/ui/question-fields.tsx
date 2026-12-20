import type { Answer } from "@/lib/training-tests";

const ANSWER_ROWS = [0, 1, 2, 3, 4, 5];

/** The boxes of one test question (TR-14): written by Quality, or drafted by Claude for Quality to edit (TR-23). */
export function QuestionFields({ q }: { q?: { text: string; place: string; many: boolean | number; answers: Answer[] } }) {
  return (
    <>
      <label className="fld">
        <span>Question</span>
        <textarea name="text" defaultValue={q?.text} required minLength={5} />
      </label>
      <div className="row">
        <label className="fld">
          <span>Right answers</span>
          <select name="many" defaultValue={q?.many ? "1" : "0"}>
            <option value="0">One answer is right</option>
            <option value="1">Several are right</option>
          </select>
        </label>
        <label className="fld">
          <span>Where the answer is in the document</span>
          <input name="place" defaultValue={q?.place} placeholder="Section 4.2" required />
        </label>
      </div>
      <div className="answers">
        <p className="micro">Answers, 2 to 6. Tick what is right.</p>
        {ANSWER_ROWS.map((i) => (
          <div key={i} className="answer">
            <input type="checkbox" name="right" value={i} defaultChecked={q?.answers[i]?.right} aria-label={`Answer ${i + 1} is right`} />
            <input name="answer" defaultValue={q?.answers[i]?.text} aria-label={`Answer ${i + 1}`} required={i < 2} />
          </div>
        ))}
      </div>
    </>
  );
}
