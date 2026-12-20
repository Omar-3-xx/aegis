"use client";

import { startTransition, useActionState, useState } from "react";
import type { Suggested } from "@/lib/test-draft";
import type { ActState } from "@/server/act";
import type { SuggestState } from "@/server/claude-draft";
import { QuestionFields } from "./question-fields";

type Save = (state: ActState, form: FormData) => Promise<ActState>;

/**
 * TR-23: "Suggest questions" on a draft test. Claude drafts questions from the issue's text; each is shown in the boxes
 * of a question, for Quality to keep as it is, edit, or drop. Nothing is added until "Add this question" is pressed, and
 * then the person who adds it is its writer and the audit trail says Claude drafted it.
 */
export function SuggestQuestions({ action, save }: { action: () => Promise<SuggestState>; save: Save }) {
  const [state, setState] = useState<SuggestState>(null);
  const [busy, setBusy] = useState(false);
  const [dropped, setDropped] = useState<number[]>([]);

  async function run() {
    setBusy(true);
    try {
      setState(await action());
      setDropped([]);
    } catch {
      setState({ ok: false, message: "Claude could not draft just now. Check the connection and try again.", at: Date.now() });
    } finally {
      setBusy(false);
    }
  }

  const shown = state?.ok ? state.questions.map((q, i) => ({ q, i })).filter((x) => !dropped.includes(x.i)) : [];
  return (
    <div className="fill-file claude-draft noprint">
      <button type="button" className="btn ghost small" onClick={run} disabled={busy} aria-busy={busy}>
        {busy ? "Drafting questions…" : state?.ok ? "Suggest other questions" : "Suggest questions"}
      </button>
      {!busy && !state ? (
        <small>Claude drafts ten to fifteen questions from the document&apos;s text, each with where its answer is. Keep, edit or drop each one: nothing is added until you add it, and you are its writer.</small>
      ) : null}
      {state && !state.ok ? (
        <p className="msg err" role="alert" key={state.at}>
          {state.message}
        </p>
      ) : null}
      {state?.ok ? (
        <div className="fill-said" role="status" key={state.at}>
          <p>
            {state.questions.length
              ? `Claude drafted ${state.questions.length === 1 ? "one question" : `${state.questions.length} questions`}. Read each against the document, correct it, then add it or drop it.`
              : "Claude drafted no question that passed AEGIS's checks. Write them yourself."}
          </p>
          {state.notes.length ? (
            <ul>
              {state.notes.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
      {shown.length ? (
        <ol className="suggested">
          {shown.map(({ q, i }) => (
            <li key={`${state?.at}-${i}`}>
              <Suggestion q={q} save={save} drop={() => setDropped((d) => [...d, i])} />
            </li>
          ))}
        </ol>
      ) : null}
    </div>
  );
}

function Suggestion({ q, save, drop }: { q: Suggested; save: Save; drop: () => void }) {
  const [state, run, pending] = useActionState(save, null);
  if (state?.ok) return <p className="msg">Added: {q.text}</p>;
  return (
    <form
      className="f"
      data-filled="claude"
      onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        startTransition(() => run(data));
      }}
    >
      <fieldset className="plain" disabled={pending}>
        <input type="hidden" name="drafted" value="question" />
        <QuestionFields q={q} />
        <div className="row">
          <button className="btn" type="submit">
            Add this question
          </button>
          <button className="btn ghost" type="button" onClick={drop}>
            Drop it
          </button>
        </div>
      </fieldset>
      {state && !state.ok ? (
        <p className="msg err" role="alert" key={state.at}>
          {state.message}
        </p>
      ) : null}
    </form>
  );
}
