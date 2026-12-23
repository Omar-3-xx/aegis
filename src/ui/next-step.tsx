import Link from "next/link";
import { checkSopAction } from "@/server/claude-advice";
import { ClaudeCheck } from "./claude-advice";
import { FillFromFile } from "./fill-from-file";
import type { ReactNode } from "react";
import { addFormAction, approvalAction, attachAction, attachFormsAction, sendForReviewAction } from "../../app/(app)/documents/actions";
import { countAr, dateIn, inside, sayIn, STATUS_AR, type Lang } from "@/lib/arabic";
import { codeWithVersion, effectiveIssue, formsOf, jobTitlesOf, latestRound, needsJobTitles, openIssue, opensDocument, STATUS_LABELS, type DocumentRow, type IssueRow } from "@/lib/documents";
import { askedFor, draftSource, packOf, STAGE_NO, stageOf, stillToDo, travelsWith, type PackItem } from "@/lib/pack";
import { commentsTogether, unsentNotes } from "@/lib/review-notes";
import { answerBefore, answeredBefore, canSettle } from "@/lib/review-round";
import { whatHolds } from "@/lib/effect-day";
import { num } from "@/lib/settings";
import { titlesAskedFor } from "@/lib/sop-requests";
import { canWriteSop, isWritten, latestSopText, typeWord } from "@/lib/sop-text";
import { isBegun, unsavedWords } from "@/lib/sop-writing";
import type { Db } from "@/lib/store/db";
import { addDays, cairoDay, showDate, showTime } from "@/lib/time";
import { jobTitles } from "@/lib/training";
import { can, getUser, has, listUsers, type User } from "@/lib/users";
import { countOf, namesOf } from "@/lib/words";
import { ActionForm } from "./client";
import { AnswerHere, BeforeItsDay, Comments, OpenAgain, PaperAgain, Reviewers, SendBack, Settle, StillToAnswer } from "./review-parts";
import { InLang, Section, Table, Tag } from "./ui";

const STEPS = ["Write", "Review", "Sign", "Effective"];
/** An approved document is proposed for use this many days after it is signed, so its people have time to read it. */
const DAYS_TO_READ = 14;

const STEPS_AR = ["كتابة", "مراجعة", "توقيع", "سارية"];

/** The four steps of every issue, and the one thing it is waiting for now. Everything else is under Details and history. */
export function NextStep({ store, user, doc, issue, lang = "en" }: { store: Db; user: User; doc: DocumentRow; issue: IssueRow; lang?: Lang }) {
  const stage = stageOf(store, issue);
  const at = STAGE_NO[stage];
  return (
    <section className="next" aria-label={sayIn(lang)("The next step", "الخطوة التالية")}>
      <ol className="steps">
        {STEPS.map((s, i) => (
          <li key={s} className={i + 1 < at ? "done" : i + 1 === at ? "now" : undefined} aria-current={i + 1 === at ? "step" : undefined}>
            <span className="no">{i + 1}</span>
            {sayIn(lang)(s, STEPS_AR[i])}
          </li>
        ))}
      </ol>
      {/* Writing and moving an SOP is in English, as its text is; the answer of its reviewer, and where it stands for whoever only reads it, are in both (GEN-16). */}
      <div className="next-body" lang="en" dir="ltr">{body(store, user, doc, issue, stage, lang)}</div>
    </section>
  );
}

/** A form (نموذج) is masculine, a document (وثيقة) is not. */
const FORM_AR: Record<string, string> = { effective: "ساري", approved: "معتمد، ولم يبدأ العمل به", obsolete: "قديم", cancelled: "ملغى" };

const Do = ({ children }: { children: ReactNode }) => <h2 className="next-do">{children}</h2>;

function body(store: Db, user: User, doc: DocumentRow, issue: IssueRow, stage: ReturnType<typeof stageOf>, lang: Lang): ReactNode {
  const controller = can(user, "manageDocuments");
  const mine = issue.author_id === user.id;
  const people = listUsers(store).filter((p) => p.status === "active");
  const author = getUser(store, issue.author_id)!.name;
  const kind = doc.type === "SOP" ? "SOP" : doc.type.toLowerCase();
  const parent = travelsWith(store, doc);
  if (lang === "ar" && !controller && !mine && !(stage === "reviewing" && latestRound(store, issue.id).some((r) => r.reviewer_id === user.id && !r.responded_at)))
    return <Stands store={store} issue={issue} stage={stage} parent={parent} author={author} />;

  if (stage === "approved") {
    const past = issue.effective_date! < cairoDay();
    const holds = !!whatHolds(store, issue.id);
    return (
      <>
        <Do>
          {past ? "Its date was" : "It becomes Effective on"} {showDate(issue.effective_date)}
          {past ? ", and it waits" : ""}
        </Do>
        {parent ? (
          <p className="acts">
            <Link className="btn" href={`/documents/${parent.code}`}>
              Open {parent.code}, which it goes with
            </Link>
          </p>
        ) : (
          <>
            <p className="small muted">
              {past ? "It takes effect by itself as soon as nothing holds it." : holds ? "It takes effect by itself on that day if nothing holds it then." : "AEGIS makes the change by itself on that day."}
              {effectiveIssue(store, doc.id) ? " The issue in use stays in use until then." : ""}
            </p>
            <BeforeItsDay store={store} user={user} doc={doc} issue={issue} />
          </>
        )}
      </>
    );
  }

  // DC-21: a form needs only its PDF, or its text written in AEGIS (DC-25), here. Everything after that happens on its
  // SOP's page.
  if (parent && !(stage === "write" && !issue.file_sha256)) {
    const written = issue.status === "draft" && draftSource(store, issue) === "text" && canWriteSop(store, user, issue.id);
    return (
      <>
        <Do>
          {issue.status === "in_review" ? "Under review" : "Ready: it goes"} with {parent.code} {parent.title}
        </Do>
        <p className="acts">
          <Link className="btn" href={`/documents/${parent.code}`}>
            Open {parent.code}
          </Link>
          {issue.file_sha256 ? <Draft issue={issue} label={`Read the ${kind}`} /> : null}
          {written ? (
            <>
              <Link className="btn ghost" href={`/documents/${doc.code}/write`}>
                Change the text
              </Link>
              <Preview code={doc.code} />
            </>
          ) : null}
        </p>
        {issue.status === "draft" && (controller || mine) && !written ? <ReplacePdf code={doc.code} issue={issue} /> : null}
      </>
    );
  }

  if (stage === "write") {
    if (!controller && !mine) return <Do>{author} is writing it</Do>;
    const left = stillToDo(store, issue.id);
    const writable = isWritten(doc.type) && canWriteSop(store, user, issue.id);
    const saved = !!latestSopText(store, issue.id), started = isBegun(store, issue.id), unsaved = unsavedWords(store, issue.id);
    const what = typeWord(doc.type);
    // DC-33: comments that came back stay in front of whoever makes the changes, also while a part is still to write.
    const said = askedFor(store, issue.id).filter((r) => r.outcome === "comments");
    if (!writable) {
      return (
        <>
          <Do>Attach the {kind} as a PDF</Do>
          <Comments store={store} said={said} />
          <AttachPdf code={doc.code} issue={issue} />
        </>
      );
    }
    if (!left.text.length) {
      return (
        <>
          <Do>{left.forms.length === 1 ? "Write its form" : "Write each form"}</Do>
          <Comments store={store} said={said} />
          <p className="small muted">Write {left.forms.length === 1 ? "the form" : "each form"} in AEGIS. It then goes for review with the SOP.</p>
          <ul className="form-todo">
            {left.forms.map((f) => {
              const begun = isBegun(store, f.issue.id);
              return (
                <li key={f.doc.id}>
                  <span>
                    <b className="id">{f.doc.code}</b> {f.doc.title}
                    {begun ? <span className="small muted"> · still to write: {stillToDo(store, f.issue.id).text.join("; ")}</span> : null}
                  </span>
                  {canWriteSop(store, user, f.issue.id) ? (
                    <Link className="btn" href={`/documents/${f.doc.code}/write`}>
                      {begun ? "Continue writing" : "Write it in AEGIS"}
                    </Link>
                  ) : null}
                </li>
              );
            })}
          </ul>
          <details className="panel">
            <summary>A form is already written in Word: attach its PDF instead</summary>
            <ActionForm action={attachFormsAction.bind(null, doc.code, issue.id)}>
              {left.forms.map((f) => (
                <label className="fld form-pdf" key={f.doc.id}>
                  <span>
                    {f.doc.code} · {f.doc.title}
                  </span>
                  <input type="file" name={`form-${f.issue.id}`} accept="application/pdf" />
                </label>
              ))}
              <button className="btn" type="submit">
                Attach
              </button>
            </ActionForm>
          </details>
          <p className="acts">
            <Link className="btn ghost" href={`/documents/${doc.code}/write`}>
              Change the text
            </Link>
            <Preview code={doc.code} />
          </p>
        </>
      );
    }
    return (
      <>
        <Do>{started ? `Finish writing the ${what}` : `Write the ${what}`}</Do>
        <Comments store={store} said={said} />
        {unsaved ? (
          <p className="small">
            The last words {unsaved.by} wrote, {showTime(unsaved.at)}, are kept but not saved. Open the text and press Save.
          </p>
        ) : started ? (
          <p className="small muted">Still to write: {left.text.join("; ")}.</p>
        ) : null}
        <p className="acts">
          <Link className="btn" href={`/documents/${doc.code}/write`}>
            {started ? "Continue writing" : "Start writing"}
          </Link>
          {saved ? <Preview code={doc.code} /> : null}
        </p>
        {started ? null : (
          <details className="panel">
            <summary>It is already written: attach its PDF instead</summary>
            <AttachPdf code={doc.code} issue={issue} />
          </details>
        )}
      </>
    );
  }

  const pack = packOf(store, doc.id);
  const withForms = pack.length ? `, with ${pack.map((p) => p.doc.code).join(", ")}` : "";

  if (stage === "send") {
    const fromText = draftSource(store, issue) === "text";
    // DC-33: comments came back. Its author answers them and sends it back; Document Control may, or may ask other reviewers.
    const asked = askedFor(store, issue.id);
    if (!controller && !asked.length) return <Do>Written. Document Control sends it for review</Do>;
    const write = fromText ? (
      <>
        <Preview code={doc.code} />
        {canWriteSop(store, user, issue.id) ? (
          <Link className="btn ghost" href={`/documents/${doc.code}/write`}>
            Change the text
          </Link>
        ) : null}
      </>
    ) : (
      <Draft issue={issue} label="Read the draft" />
    );
    const send = (
      <ActionForm action={sendForReviewAction.bind(null, doc.code, issue.id)}>
        <Reviewers store={store} issueId={issue.id} />
        <p className="small muted">
          They have {num(store, "P-01")} working days to answer. AEGIS sends them {doc.code}
          {withForms}.
        </p>
        <p className="acts">
          <button className="btn" type="submit">
            Send for review
          </button>
          {asked.length ? null : write}
        </p>
      </ActionForm>
    );
    const check = fromText && doc.type === "SOP" && (controller || mine) ? (
      <ClaudeCheck
        action={checkSopAction.bind(null, issue.id)}
        label="Check the SOP before it goes"
        intro="AEGIS checks its codes against the register and its abbreviations and definitions against the text; Claude reads for roles with no responsibilities, forms named by title, and job titles missing from the training matrix."
        none="Nothing to point out in the saved text."
      />
    ) : null;
    if (asked.length) {
      const said = asked.filter((r) => r.outcome === "comments"), answers = mine || controller, settles = canSettle(store, user, issue.id);
      const sent = commentsTogether(store, issue.id), notes = sent.reduce((n, x) => n + x.notes.length, 0), left = sent.filter((x) => x.left.length);
      return (
        <>
          <Do>
            {namesOf(said.map((r) => r.reviewer_name))} asked for changes{answers ? "" : `. ${author} answers them`}
          </Do>
          {/* DC-41: whoever answers the comments reads each one beside its line. Whoever decides, or only follows it, reads them here. */}
          <Comments store={store} said={said} lines={!answers || settles} />
          {settles ? <Settle doc={doc} issue={issue} /> : null}
          {answers ? (
            <>
              {notes ? (
                <p className="small">
                  {left.length ? `Still to answer: ${left.map((x) => `${countOf(x.left.length, "comment")} in ${x.item.doc.code}`).join(", ")}.` : "Every comment is answered."}
                </p>
              ) : null}
              <AnswerHere store={store} user={user} doc={doc} issue={issue} />
              {fromText ? (
                <p className="acts">
                  <Link className="btn" href={`/documents/${doc.code}/write`}>
                    {left.length || !notes ? "Answer the comments on the page" : "Open the page and send it back"}
                  </Link>
                  <Preview code={doc.code} />
                </p>
              ) : (
                <>
                  <p className="acts">{write}</p>
                  <ReplacePdf code={doc.code} issue={issue} open />
                  <SendBack store={store} user={user} doc={doc} issue={issue} />
                </>
              )}
            </>
          ) : (
            <p className="acts">{write}</p>
          )}
          {check}
          {controller ? (
            <details className="panel">
              <summary>Send it to other reviewers instead</summary>
              {send}
            </details>
          ) : null}
        </>
      );
    }
    return (
      <>
        <Do>Choose who reviews it</Do>
        {fromText ? null : <ReplacePdf code={doc.code} issue={issue} />}
        {check}
        {send}
      </>
    );
  }

  const round = latestRound(store, issue.id);
  if (stage === "reviewing") {
    const own = round.find((r) => r.reviewer_id === user.id && !r.responded_at);
    const waiting = round.filter((r) => !r.responded_at);
    if (own) {
      const before = answerBefore(store, issue.id, user.id), written = unsentNotes(store, issue.id, user.id).length;
      const say = sayIn(lang);
      return (
        <InLang lang={lang}>
          <Do>
            {before ? say("Read what changed since you answered, then answer again", "اقرأ ما تغيّر بعد ردك، ثم أجب من جديد") : say("Read it, then give your answer", "اقرأها، ثم اكتب ردك")}{" "}
            {say("by", "قبل")} {dateIn(lang, own.due_on)}
          </Do>
          {written ? (
            <p className="small">
              {say(`You wrote ${countOf(written, "comment")} and have not sent ${written === 1 ? "it" : "them"} yet.`, `كتبت ${countAr(written, "ملاحظة واحدة", "ملاحظتين", "ملاحظات", "ملاحظة")} ولم تُرسل بعد.`)}
            </p>
          ) : null}
          {/* DC-40: it is read, commented on and answered on its own pages. */}
          <p className="acts">
            <Link className="btn" href={`/documents/${doc.code}/review`}>
              {written ? say("Go on with your review", "متابعة المراجعة") : say("Read and review it", "قراءة الوثيقة ومراجعتها")}
            </Link>
            <Draft issue={issue} label={say("See its paper", "الشكل المطبوع")} />
            {pack.map((p) => (
              <Draft key={p.doc.id} issue={p.issue} label={p.doc.code} />
            ))}
          </p>
          <PaperAgain store={store} user={user} doc={doc} issue={issue} />
          {controller && waiting.length > 1 ? <StillToAnswer store={store} user={user} doc={doc} issue={issue} /> : null}
        </InLang>
      );
    }
    return (
      <>
        <Do>Waiting for {namesOf(waiting.map((r) => r.reviewer_name))}</Do>
        <PaperAgain store={store} user={user} doc={doc} issue={issue} />
        <StillToAnswer store={store} user={user} doc={doc} issue={issue} />
        <p className="acts">
          <Draft issue={issue} label="Read the draft" />
        </p>
      </>
    );
  }

  // Comments recorded before AEGIS moved a document back by itself (DC-33): Document Control opens it, and its author answers.
  if (stage === "comments") {
    const said = round.filter((r) => r.outcome === "comments");
    return (
      <>
        <Do>{namesOf(said.map((r) => r.reviewer_name))} asked for changes</Do>
        <Comments store={store} said={said} lines />
        {controller ? <OpenAgain doc={doc} issue={issue} reason="Changes asked for in the review." /> : <p className="small muted">Document Control opens it for changes.</p>}
      </>
    );
  }

  // DC-31: an answer given on what the document said before does not carry a signature.
  const old = [...new Set(answeredBefore(store, issue.id).map((r) => r.reviewer_name))];
  if (old.length) {
    return (
      <>
        <Do>It changed after it was reviewed, so it is reviewed again</Do>
        <p className="small muted">{old.join(", ")} answered on what it said before, or before AEGIS kept what each answer was given on.</p>
        {controller ? <OpenAgain doc={doc} issue={issue} reason="Its review was not on what it says now." /> : <p className="small muted">Document Control opens it and sends it again.</p>}
      </>
    );
  }

  if (!controller) {
    return (
      <>
        <Do>Reviewed. The paper is signed by hand next</Do>
        <p className="acts">
          <Draft issue={issue} label="Read the draft" />
        </p>
      </>
    );
  }
  return (
    <>
      <Do>Print it, sign it by hand, attach the scan</Do>
      <PaperAgain store={store} user={user} doc={doc} issue={issue} />
      <Sign store={store} doc={doc} issue={issue} people={people} pack={pack} />
    </>
  );
}

/** GEN-16: an employee who has nothing to do here, such as a reviewer who has answered, reads where it stands in Arabic. */
function Stands({ store, issue, stage, parent, author }: { store: Db; issue: IssueRow; stage: ReturnType<typeof stageOf>; parent: DocumentRow | null; author: string }) {
  const waiting = latestRound(store, issue.id).filter((r) => !r.responded_at).map((r) => inside(r.reviewer_name)).join(" و");
  const cameBack = askedFor(store, issue.id).length > 0;
  const now =
    stage === "approved" ? `معتمدة، ويبدأ العمل بها في ${dateIn("ar", issue.effective_date!)}`
    : parent ? `تمر بخطواتها مع ${inside(parent.code)}`
    : stage === "write" || stage === "send" ? (cameBack ? `عادت إلى ${inside(author)} للرد على الملاحظات` : `تُكتب الآن، عند ${inside(author)}`)
    : stage === "reviewing" ? `في انتظار رد ${waiting}`
    : stage === "comments" ? "تعود إلى كاتبها ومعها الملاحظات"
    : answeredBefore(store, issue.id).length ? "تغيّرت بعد مراجعتها، لذلك تُراجع من جديد"
    : "انتهت مراجعتها، والخطوة التالية هي التوقيع";
  return (
    <InLang lang="ar">
      <Do>{now}</Do>
      <p className="acts">
        {parent ? (
          <Link className="btn" href={`/documents/${parent.code}`}>
            فتح {parent.code}
          </Link>
        ) : null}
        <Draft issue={issue} label="الشكل المطبوع" />
      </p>
    </InLang>
  );
}

function Sign({ store, doc, issue, people, pack }: { store: Db; doc: DocumentRow; issue: IssueRow; people: User[]; pack: PackItem[] }) {
  const today = cairoDay();
  const authors = new Set([issue.author_id, ...pack.map((p) => p.issue.author_id)]);
  // DC-31: whoever reviewed it does not approve it.
  const reviewed = new Set([issue, ...pack.map((p) => p.issue)].flatMap((i) => latestRound(store, i.id).map((r) => r.reviewer_id)));
  const signers = people.filter((p) => has(p, "quality_approver") && !authors.has(p.id) && !reviewed.has(p.id) && !p.roles.includes("system_admin"));
  return (
    <>
      <p className="acts">
        <Draft issue={issue} label={`Print ${doc.code}`} main />
        {pack.map((p) => (
          <Draft key={p.doc.id} issue={p.issue} label={`Print ${p.doc.code}`} />
        ))}
      </p>
      <ActionForm action={approvalAction.bind(null, doc.code, issue.id)}>
        <label className="fld">
          <span>Scan of the signed paper</span>
          <input type="file" name="scan" accept="application/pdf,image/png,image/jpeg" required />
          {pack.length ? <small>One scan of {doc.code} with its forms behind it. They are approved together.</small> : null}
        </label>
        <FillFromFile input="scan" />
        <div className="row">
          <label className="fld">
            <span>Approved by</span>
            <select name="approver" required>
              {signers.length === 1 ? null : <option value="">{signers.length ? "Choose" : "Nobody can sign it"}</option>}
              {signers.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            {signers.length ? null : <small>A Quality Approver who did not write or review it signs it.</small>}
          </label>
          <label className="fld">
            <span>Signed on</span>
            <input type="date" name="approvedOn" max={today} defaultValue={today} required />
          </label>
          <label className="fld">
            <span>In use from</span>
            <input type="date" name="effective" defaultValue={addDays(today, Math.min(DAYS_TO_READ, num(store, "P-02")))} required />
            <small>Within {num(store, "P-02")} days of signing. Until then its people read it and sign.</small>
          </label>
        </div>
        {needsJobTitles(doc.type) ? <WhoNeedsIt store={store} doc={doc} issue={issue} /> : null}
        <button className="btn" type="submit">
          Record the approval
        </button>
      </ActionForm>
    </>
  );
}

/**
 * DC-34: an approved document is for somebody. The job titles that need it go into the training matrix with the approval. DC-46:
 * those of the people it was asked for are ticked already, and whoever records the approval may change them.
 */
function WhoNeedsIt({ store, doc, issue }: { store: Db; doc: DocumentRow; issue: IssueRow }) {
  const asked = new Set(titlesAskedFor(store, issue.id));
  const have = jobTitlesOf(store, doc.id);
  const others = jobTitles(store).filter((t) => !have.some((h) => h.toLowerCase() === t.toLowerCase()));
  const list = (
    <div className="checks">
      {others.map((t) => (
        <label className="check" key={t}>
          <input type="checkbox" name="jobTitle" value={t} defaultChecked={asked.has(t)} />
          <span>{t}</span>
        </label>
      ))}
    </div>
  );
  // Never ticked from the scan: who is trained on it is decided here.
  return have.length ? (
    <div data-no-fill="">
      <p className="small">
        <b>Who needs it:</b> {have.join(", ")}.
      </p>
      {others.length ? (
        <details className="panel" open={others.some((t) => asked.has(t))}>
          <summary>Add a job title</summary>
          {list}
        </details>
      ) : null}
    </div>
  ) : (
    <div data-no-fill="">
      <p className="small">
        <b>Who needs it.</b> {asked.size ? "The job titles of the people it was asked for are ticked. Change them if you need to." : "Tick each job title."} Its people are asked to read it and sign before its date.
      </p>
      {list}
    </div>
  );
}

function Draft({ issue, label, main = false }: { issue: IssueRow; label: string; main?: boolean }) {
  if (!issue.file_sha256) return null;
  return (
    <a className={main ? "btn" : "btn ghost"} href={`/files/${issue.id}/file`} target="_blank" rel="noopener">
      {label}
    </a>
  );
}

function ReplacePdf({ code, issue, open = false }: { code: string; issue: IssueRow; open?: boolean }) {
  return (
    <details className="panel" open={open}>
      <summary>Replace the PDF</summary>
      <AttachPdf code={code} issue={issue} />
    </details>
  );
}

function Preview({ code }: { code: string }) {
  return (
    <a className="btn ghost" href={`/documents/${code}/paper`} target="_blank" rel="noopener">
      See the paper
    </a>
  );
}

function AttachPdf({ code, issue }: { code: string; issue: IssueRow }) {
  return (
    <ActionForm action={attachAction.bind(null, code, issue.id)}>
      <label className="fld">
        <span>The PDF</span>
        <input type="file" name="file" accept="application/pdf" required />
      </label>
      <button className="btn" type="submit">
        Attach
      </button>
    </ActionForm>
  );
}

/** The forms of a document: where each one stands, and one line to add another while the document is a Draft. */
export function FormsOf({ store, user, doc, open, lang = "en" }: { store: Db; user: User; doc: DocumentRow; open: IssueRow | null; lang?: Lang }) {
  const say = sayIn(lang);
  // DC-09: a form still in preparation is listed only to those who may open it.
  const forms = formsOf(store, doc.id).filter((f) => opensDocument(store, user, f.id));
  const canAdd = !!open && open.status === "draft" && can(user, "manageDocuments") && (doc.type === "SOP" || doc.type === "Policy" || doc.type === "Manual");
  if (!forms.length && !canAdd) return null;
  return (
    <Section title={say(`Forms of this ${doc.type === "SOP" ? "SOP" : doc.type.toLowerCase()}`, "نماذجها")} count={forms.length || undefined}>
      {forms.length ? (
        <Table
          rows={forms}
          keyOf={(f) => f.id}
          empty=""
          dim={(f) => !!f.cancelled}
          columns={[
            {
              label: say("Code", "الكود"),
              width: "12rem",
              cell: (f) => {
                const shown = effectiveIssue(store, f.id) ?? openIssue(store, f.id);
                return (
                  <Link className="id" href={`/documents/${f.code}`}>
                    {shown ? codeWithVersion(f, shown.issue_no) : f.code}
                  </Link>
                );
              },
            },
            { label: say("Title", "العنوان"), cell: (f) => <bdi>{f.title}</bdi> },
            {
              label: say("Status", "الحالة"),
              width: "13rem",
              cell: (f) => {
                const now = openIssue(store, f.id);
                if (f.cancelled) return <Tag kind="cancelled">{say(STATUS_LABELS.cancelled, "ملغى")}</Tag>;
                if (now?.status === "draft" && !now.file_sha256) {
                  // DC-25: a form written in AEGIS needs no PDF; its paper is made when its SOP is sent.
                  if (draftSource(store, now) !== "text") return <Tag kind="open">{say("To write", "لم يُكتب بعد")}</Tag>;
                  return stillToDo(store, now.id).text.length ? <Tag kind="open">{say("Being written", "قيد الكتابة")}</Tag> : <Tag kind="draft">{say("Written", "مكتوب")}</Tag>;
                }
                const status = effectiveIssue(store, f.id) ? "effective" : (now?.status ?? "draft");
                return <Tag kind={status}>{say(STATUS_LABELS[status], FORM_AR[status] ?? STATUS_AR[status])}</Tag>;
              },
            },
          ]}
        />
      ) : null}
      {canAdd ? (
        <ActionForm action={addFormAction.bind(null, doc.code, open.id)} className="f sop-add">
          <label className="fld">
            <span>Add a form by its title</span>
            <input name="formTitle" required minLength={3} />
          </label>
          <button className="btn ghost" type="submit">
            Add the form
          </button>
        </ActionForm>
      ) : null}
    </Section>
  );
}
