import { createHash } from "node:crypto";
import type { Lang } from "./arabic.ts";
import { has, type Role, type User } from "./users.ts";

/**
 * GEN-06: what each role does in AEGIS, one straight line of steps for each situation. A person finds the guide of every role
 * they hold on Home, reads it in AEGIS or keeps it as a PDF. The words here are the only ones: the page shows them, and the
 * PDFs in src/guides are printed from them (QMS/_build Workflow per role/make-roles.mjs), so a step that changes on a screen is
 * changed here, and its PDF printed again, in the same release (a test compares the two).
 *
 * A step is "WHO|what they do", and the reader is YOU (أنت). In `say`, **words** stand out and «words» are a button's own.
 */
export type GuideRow = { t: string; steps: string[]; say: string; /** The situation in Arabic, printed beside it on the English PDF. */ ar?: string };
export type GuidePage = { title: [string, string]; rows: GuideRow[] };
export type Guide = {
  id: string; name: string; ar: string;
  pages: GuidePage[];
  /** For the roles whose own pages are in Arabic (GEN-16). */
  inArabic?: GuidePage[];
  /** Whose guide it is. A line manager is not a role of AEGIS but whoever has people under them, by the staff list. */
  of: Role | "line manager";
};

export const YOU: Record<Lang, string> = { en: "YOU", ar: "أنت" };

export const GUIDES: Guide[] = [
  {
    id: "inspector", of: "inspector", name: "Inspector", ar: "المفتش",
    pages: [{ title: ["Read everything,", "change nothing."], rows: [
      { t: "You want to look around", ar: "تريد أن تطّلع بنفسك", steps: ["YOU|Read the documents, in use and older", "YOU|Read the records and the training", "YOU|Read who did what, and when", "YOU|Print what you need"], say: "**You never see a draft,** and nothing you press changes a record." },
      { t: "You want proof of one thing", ar: "تريد إثباتًا لشيء واحد", steps: ["YOU|On your Home, choose a document or a person", "YOU|Press «Show it», and read the proof", "YOU|Want it as one file? Ask Quality", "QUALITY|Makes the file, and gives it to you", "YOU|Open the file on your Home"], say: "**Is something missing?** It is said first, on the page and in the file, and never hidden." },
    ] }],
  },
  {
    id: "system-administrator", of: "system_admin", name: "System Administrator", ar: "مدير النظام",
    pages: [{ title: ["People get in,", "and the system runs."], rows: [
      { t: "Somebody joins, moves or leaves", ar: "موظف انضم أو انتقل أو ترك العمل", steps: ["AEGIS|Reads the staff list from Phoenix every night", "AEGIS|Opens, changes or closes the account", "YOU|Give a role if one is needed, and say why"], say: "**Too many changes at once?** AEGIS stops, and waits for you to look." },
      { t: "An account is locked", ar: "حساب مقفول", steps: ["AEGIS|Locks it after five wrong passwords", "YOU|Ask the person whether it was them", "YOU|Unlock it"], say: "**Ask first, unlock second.**" },
      { t: "Twice a year: does everyone have the right access?", ar: "مرتان في السنة: هل الصلاحيات صحيحة؟", steps: ["YOU|Start the access review", "MANAGERS|Confirm their people, in 10 working days", "YOU|Make the changes they ask for", "QUALITY APPROVER|Signs it closed"], say: "**Your own access** is changed by another administrator, never by you." },
      { t: "Every night", ar: "كل ليلة", steps: ["AEGIS|Checks itself, and takes a backup", "AEGIS|Tells you when something failed", "YOU|Read the notice, and see to it"], say: "**Every week,** open «Administration», then «Backup», and keep a copy outside. **In December,** write the holidays of next year." },
    ] }],
  },
  {
    id: "quality-approver", of: "quality_approver", name: "Quality Approver", ar: "مسؤول اعتماد الجودة",
    pages: [
      { title: ["You decide", "about the documents."], rows: [
        { t: "Somebody asks for an SOP", ar: "أحد يطلب SOP", steps: ["A PERSON|Says what is needed, and why", "YOU|Press «Read and decide»", "YOU|Say yes or no, and sign the form", "YOU|Press «Record the decision»", "DOCUMENT CONTROL|Yes? Starts writing it"], say: "**No?** Write why. The person who asked reads it. **Every three years** you also say whether each SOP is still right." },
        { t: "An SOP is ready for your signature", ar: "SOP جاهز لتوقيعك", steps: ["REVIEWERS|Have all answered", "YOU|Read it, with what they said", "YOU|Sign the printed paper by hand", "DOCUMENT CONTROL|Scans it, and gives the day it starts", "AEGIS|Puts it in use on that day"], say: "**Not right?** It goes back to its writer, with the reason. **Some staff have not signed by that day?** You decide: wait for them, or let it start." },
        { t: "A month has ended", ar: "انتهى الشهر", steps: ["AEGIS|Makes one page about the month", "YOU|Read harm and recalls first", "YOU|Then read what is late, and with whom", "YOU|Write what is done about it, and sign", "THE CEO|Reads the page"], say: "**You have 5 working days.** After that the page goes to the CEO without your signature." },
      ] },
      { title: ["Something went wrong.", "What happens now?"], rows: [
        { t: "Somebody reported something", ar: "وصل بلاغ", steps: ["A PERSON|Presses «Report it»", "YOU|Press «Sort it», the same working day", "YOU|Say what it is, and how serious", "YOU|Choose who follows it to its end", "AEGIS|Opens the record, with their words in it"], say: "**Nothing to follow?** Write an answer, and the person reads it. **Somebody was hurt,** and the safety team did not open it for 2 hours? Call them." },
        { t: "A complaint: somebody is not happy with a product", ar: "شكوى من منتج", steps: ["QUALITY|Writes it down, and says that it arrived", "YOU|Say how serious it is, within 1 working day", "THE TEAM|Finds the cause, within 30 days", "YOU|Decide: was the person right? What about the stock?", "QUALITY|Answers the person"], say: "**Very serious?** The CEO and the Authority are told. **Was the person right?** It needs a plan, so that it does not happen again (CAPA). At the end you close it." },
        { t: "A deviation: we did not follow our own rule", ar: "انحراف: لم نتبع إجراءاتنا", steps: ["A PERSON|Reports it the same working day", "YOU|Say how serious it is, and who looks into it", "THAT PERSON|Finds the cause, and puts it right", "YOU|Decide about each batch it touched", "YOU|Close it, after Quality checked it"], say: "**Minor:** closed within 15 days. **More serious:** within 30 days. **Critical:** the CEO is told within 24 hours." },
      ] },
      { title: ["Put it right,", "or change it for good."], rows: [
        { t: "A CAPA: a problem must not come back", ar: "CAPA: مشكلة يجب ألا تتكرر", steps: ["THE OWNER|Finds the cause, and writes a plan", "YOU|Approve the plan, or send it back", "EACH PERSON|Does their part, and shows it is done", "QUALITY|Checks later: did the problem stop?", "YOU|It stopped? Close it"], say: "**It did not stop?** The owner looks for the cause again, and writes a new plan." },
        { t: "A change: somebody wants us to work differently", ar: "تغيير في طريقة العمل", steps: ["A PERSON|Proposes the change", "YOU|Say how big it is, and who it touches", "THOSE PEOPLE|Say what it would do to their work", "YOU|Approve it, send it back, or refuse it", "THE OWNER|Makes the change, and not before"], say: "**Afterwards** somebody other than its owner checks that it worked, and you close it. You never decide a change that you proposed." },
        { t: "Stock that fails a check", ar: "بضاعة غير مطابقة", steps: ["THE STORE|Labels it Not for sale, and sets it apart", "YOU|Say how risky it is, and hold other stock", "THE TEAM|Finds the cause", "YOU|Decide what happens to the stock", "THE STORE|Does it, and shows the proof"], say: "**You decide within 30 days** of the report. At the end the quantities must agree, or you write why. Then you close it." },
      ] },
      { title: ["Batches, recalls,", "and audits."], rows: [
        { t: "A new batch arrives", ar: "وصلت تشغيلة جديدة", steps: ["THE STORE|Keeps it apart, and checks the delivery", "THE TEAM|Checks its registration and its papers", "QUALITY|Completes the nine checks", "YOU|Release it, reject it or hold it, and sign", "THE STORE|Released? Moves it to the stock for sale"], say: "**No pack is sold before that signature.** Whoever did the nine checks never signs the release." },
        { t: "A recall: a batch may harm people", ar: "استرجاع تشغيلة من السوق", steps: ["QUALITY|Says how dangerous it is, the same day", "YOU|Decide with the CEO: take it back, or not", "THE TEAM|Stops the sale, and tells everyone who has it", "THE STORE|Gets the packs back, and counts them", "YOU|Approve the count"], say: "**The sale stops within 24 hours.** The Authority is told right after the decision, and has a final report. When everything is done, you close it." },
        { t: "An audit: we check our own work", ar: "تدقيق داخلي", steps: ["THE AUDITOR|Tells the department 10 working days before", "THE AUDITOR|Looks at the work, and writes what was found", "YOU|Read the report, and approve it", "THE DEPARTMENT|Says why it happened, and what it will do", "THE AUDITOR|Checks that it was done"], say: "**An accepted answer becomes a plan (CAPA),** and you approve it. An auditor never checks their own work. At the end you close the audit." },
      ] },
    ],
  },
  {
    id: "document-controller", of: "document_controller", name: "Document Controller", ar: "ضبط الوثائق",
    pages: [{ title: ["Write it, print it,", "test it."], rows: [
      { t: "A new SOP is needed", ar: "مطلوب SOP جديد", steps: ["QUALITY APPROVER|Agrees that it is needed", "YOU|Write it in AEGIS, with its forms", "REVIEWERS|Read it, and comment", "QUALITY APPROVER|Signs the printed paper", "YOU|Scan it, and give the day it starts"], say: "**Comments?** Each one is answered, and it goes back to the same reviewers. **Before the day it starts,** the staff read it and sign." },
      { t: "Somebody needs a printed copy", ar: "أحد يحتاج نسخة مطبوعة", steps: ["YOU|Give the copy a number, and a person to keep it", "YOU|Print it, with its stamp", "THE KEEPER|Signs for it", "THE KEEPER|Gives it back when a new issue starts", "YOU|Destroy the old copy, and record it"], say: "**Old copies come back within 5 working days.** A lost one is written down, with the reason. A copy is never photocopied." },
      { t: "An SOP needs a test", ar: "الـ SOP يحتاج اختبارًا", steps: ["YOU|Write the questions", "QUALITY APPROVER|Checks them, and signs", "STAFF|Take the test: 80% is a pass", "STAFF|Sign that they read the SOP", "AEGIS|Gives the certificate"], say: "**Not passed?** You arrange the training again and record it, and they try again. Whoever wrote a test never signs it." },
    ] }],
  },
  {
    id: "qppv", of: "qppv", name: "QPPV", ar: "مسؤول اليقظة الدوائية",
    pages: [{ title: ["One question:", "is it a safety case?"], rows: [
      { t: "Somebody may have been hurt", ar: "ربما تأذى أحد", steps: ["AEGIS|Asks you at once", "YOU|Press «Read and answer», and read it", "YOU|Call, if something is missing", "YOU|Say yes or no, how serious, and sign", "YOU|Yes? Work the case, and write its number"], say: "**Serious?** Quality tells the CEO the same day. **You did not open it for 2 hours?** Quality calls you. Later your deputy has the question too." },
      { t: "More is told about the same harm", ar: "وصلت معلومات أخرى عن الضرر نفسه", steps: ["A PERSON|Adds to what they reported", "AEGIS|Asks you again, at once", "YOU|Read what is new", "YOU|Answer again, say why, and sign"], say: "**Your first answer is never lost.** The new one is written under it, and the last one counts." },
      { t: "The safety of medicines is audited", ar: "تدقيق على اليقظة الدوائية", steps: ["THE AUDITOR|Sends the notice", "AEGIS|Tells you, on your Home", "YOU|Read the report, once it is approved", "YOU|Read the plans, once every answer is accepted"], say: "**AEGIS keeps the time you opened each paper.** An auditor can see that you had it." },
    ] }],
  },
  {
    id: "deputy-qppv", of: "qppv_deputy", name: "Deputy QPPV", ar: "نائب مسؤول اليقظة الدوائية",
    pages: [{ title: ["You stand in,", "so nothing waits."], rows: [
      { t: "The QPPV has not answered yet", ar: "المسؤول لم يرد بعد", steps: ["THE QPPV|Has the question first", "AEGIS|Gives it to you too, when it has waited", "YOU|Read it, and call if something is missing", "YOU|Say yes or no, how serious, and sign", "YOU|Yes? Work the case, and write its number"], say: "**When?** At 17:00, or 4 hours after it was sent, whichever is later. At once, when the QPPV cannot sign in. One answer, from either of you, is enough." },
      { t: "More is told about the same harm", ar: "وصلت معلومات أخرى عن الضرر نفسه", steps: ["A PERSON|Adds to what they reported", "THE QPPV|Is asked again first", "AEGIS|Asks you too, when it has waited", "YOU|Answer again, say why, and sign"], say: "**The first answer is never lost.** The new one is written under it, and the last one counts." },
    ] }],
  },
  {
    id: "reviewer", of: "reviewer", name: "Reviewer", ar: "المراجع",
    pages: [{ title: ["Read it, and say", "what is not right."], rows: [
      { t: "A draft comes to you", ar: "وصلتك مسودة لتراجعها", steps: ["DOCUMENT CONTROL|Sends you the draft with its forms", "YOU|Press «Review», and read it", "YOU|Not right? Press the line, and write beside it", "YOU|Send your comments, or say you have none"], say: "**You have 5 working days.** After that, somebody else may be asked. You never review what you wrote yourself." },
      { t: "It comes back to you, corrected", ar: "رجعت إليك بعد التصحيح", steps: ["THE WRITER|Answers each of your comments", "YOU|Read «What changed» first", "YOU|Answer again, in the same way", "QUALITY APPROVER|Signs it, when every reviewer has answered"], say: "**Still not agreed after two rounds?** A Quality Approver may decide." },
    ] }],
    inArabic: [{ title: ["اقرأ المسودة،", "واكتب ما ليس صحيحًا."], rows: [
      { t: "وصلتك مسودة لتراجعها", steps: ["ضبط الوثائق|يرسل إليك المسودة ونماذجها", "أنت|اضغط «مراجعة» واقرأها", "أنت|شيء غير صحيح؟ اضغط على السطر واكتب بجانبه", "أنت|أرسل ملاحظاتك، أو قل إنه لا توجد ملاحظات"], say: "**أمامك 5 أيام عمل.** بعدها قد يُطلب ذلك من شخص آخر. ولا تراجع ما كتبته بنفسك." },
      { t: "رجعت إليك بعد التصحيح", steps: ["الكاتب|يرد على كل ملاحظة كتبتها", "أنت|اقرأ «ما تغيّر» أولًا", "أنت|رد مرة أخرى بالطريقة نفسها", "مسؤول اعتماد الجودة|يوقّعها بعد رد كل المراجعين"], say: "**لا اتفاق بعد جولتين؟** لمسؤول اعتماد الجودة أن يقرر." },
    ] }],
  },
  {
    id: "line-manager", of: "line manager", name: "Line manager", ar: "المدير المباشر",
    pages: [{ title: ["Your people,", "and your work."], rows: [
      { t: "Somebody in your team is late with training", ar: "أحد أعضاء فريقك متأخر في التدريب", steps: ["YOU|On your Home, open «Late training in your team»", "YOU|Speak to each of them", "THAT PERSON|Reads the document and signs it", "AEGIS|Takes it off the late list"], say: "**Are they on leave?** Press your own name, then «Your training». Open «Somebody is on leave», and give the day they are back. What was due before that day moves to it." },
      { t: "Twice a year: does your team have the right access?", ar: "مرتان في السنة: هل صلاحيات فريقك صحيحة؟", steps: ["ADMINISTRATOR|Starts the check", "YOU|Look at each of your people", "YOU|Say it is right, or what must change", "YOU|Sign with your own password", "ADMINISTRATOR|Makes the changes"], say: "**You have 10 working days.** You never confirm your own access: your manager does, or Quality." },
      { t: "You are asked about your own work", ar: "سؤال عن عمل إدارتك", steps: ["AEGIS|Puts the question on your Home", "YOU|Read it: an SOP, a change, or what an audit found", "YOU|Answer in your own words", "WHO ASKED|Reads your answer, or asks you again"], say: "**You have 30 days** for an SOP or for what an audit found. **You need a new SOP?** Press «Ask for an SOP»." },
    ] }],
    inArabic: [{ title: ["فريقك،", "وعمل إدارتك."], rows: [
      { t: "أحد أعضاء فريقك متأخر في التدريب", steps: ["أنت|في صفحتك الرئيسية افتح «تدريب متأخر في فريقك»", "أنت|تحدّث مع كل منهم", "الموظف|يقرأ الوثيقة ويوقّع عليها", "AEGIS|يحذفه من قائمة المتأخرين"], say: "**في إجازة؟** اضغط على اسمك ثم «تدريبك»، وافتح «أحد أعضاء الفريق في إجازة» واكتب يوم العودة. ما كان موعده قبل هذا اليوم ينتقل إليه." },
      { t: "مرتان في السنة: هل صلاحيات فريقك صحيحة؟", steps: ["مدير النظام|يبدأ المراجعة", "أنت|راجع كل فرد في فريقك", "أنت|قل إنها صحيحة، أو ما الذي يجب أن يتغير", "أنت|وقّع بكلمة مرورك", "مدير النظام|ينفّذ التغييرات"], say: "**أمامك 10 أيام عمل.** ولا تؤكد صلاحياتك أنت: يؤكدها مديرك أو الجودة." },
      { t: "سؤال عن عمل إدارتك", steps: ["AEGIS|يضع السؤال في صفحتك الرئيسية", "أنت|اقرأه: عن SOP أو تغيير أو ما وجده تدقيق", "أنت|أجب بكلماتك", "صاحب السؤال|يقرأ ردك، أو يسألك من جديد"], say: "**أمامك 30 يومًا** للرد على SOP أو على ما وجده تدقيق. **تحتاج SOP جديدًا؟** اضغط «طلب SOP»." },
    ] }],
  },
  {
    id: "employee", of: "employee", name: "Employee", ar: "كل موظف",
    pages: [{ title: ["Three things", "everyone does."], rows: [
      { t: "A document comes to you", ar: "وصلتك وثيقة لتقرأها وتوقّع عليها", steps: ["YOU|Open AEGIS. The document is on your Home", "YOU|Press «Read and sign», and read it", "YOU|Take its short test, if it has one", "YOU|Sign with your own password", "AEGIS|Records it. Passed a test? You get a certificate"], say: "**Test not passed?** Quality trains you again, and you take it again. **Never sign for anybody else.**" },
      { t: "Something went wrong", ar: "حدث شيء غير مضبوط", steps: ["YOU|Make it safe first: stop, or set the pack apart", "YOU|Press «Report it», and say what you saw", "QUALITY|Reads it the same working day", "QUALITY|Follows it to its end, or answers you", "YOU|See the answer on your Home"], say: "**Was somebody hurt, or are you not sure?** Say so, and the medicine safety team is asked at once. **Never write a patient's name.**" },
      { t: "You want to do something differently", ar: "تريد أن تعمل شيئًا بطريقة مختلفة", steps: ["YOU|Ask first. Do not start yet", "YOU|Press the button for it, and say why", "QUALITY|Reads it, and decides: yes or no", "YOU|Read the answer on your Home", "YOU|Yes? Do it exactly as it was approved"], say: "**Which button?** A document is wrong: open it, then «Ask for a change». Only this time: «Report it», then «Ask to do it differently once». From now on: «Report it», then «Propose a change»." },
    ] }],
    inArabic: [{ title: ["ثلاثة أشياء", "يفعلها الجميع."], rows: [
      { t: "وصلتك وثيقة لتقرأها وتوقّع عليها", steps: ["أنت|افتح AEGIS. تجد الوثيقة في صفحتك الرئيسية", "أنت|اضغط «قراءة وتوقيع» واقرأها", "أنت|أجب عن اختبارها إن وُجد", "أنت|وقّع بكلمة مرورك", "AEGIS|يسجّل توقيعك. نجحت في اختبار؟ تصلك شهادة"], say: "**لم تنجح في الاختبار؟** تدرّبك الجودة مرة أخرى، ثم تعيده. **لا توقّع عن أحد غيرك.**" },
      { t: "حدث شيء غير مضبوط", steps: ["أنت|امنع الضرر أولًا: أوقف العمل، أو اعزل العبوة", "أنت|اضغط «إبلاغ» واكتب ما رأيته", "الجودة|تقرؤه في يوم العمل نفسه", "الجودة|تتابعه حتى نهايته، أو ترد عليك", "أنت|تجد الرد في صفحتك الرئيسية"], say: "**تأذى أحد، أو لست متأكدًا؟** اكتب ذلك، فيصل السؤال إلى اليقظة الدوائية في الحال. **لا تكتب اسم أي مريض.**" },
      { t: "تريد أن تعمل شيئًا بطريقة مختلفة", steps: ["أنت|اطلب أولًا. لا تبدأ الآن", "أنت|اضغط الزر المناسب، واكتب السبب", "الجودة|تقرأ الطلب، وتوافق أو ترفض", "أنت|اقرأ الرد في صفحتك الرئيسية", "أنت|تمت الموافقة؟ نفّذ ما وافقوا عليه فقط"], say: "**أي زر؟** في الوثيقة خطأ: افتحها ثم «طلب تعديل». هذه المرة فقط: «إبلاغ» ثم «طلب استثناء مؤقت». من الآن فصاعدًا: «إبلاغ» ثم «اقتراح تغيير»." },
    ] }],
  },
];

/** Fourteen words a person meets in AEGIS, in plain language: the word, what it means, then both in Arabic. */
export const WORDS: [string, string, string, string][] = [
  ["Home", "The first page of AEGIS. What waits for you is there.", "الصفحة الرئيسية", "أول صفحة، وفيها المطلوب منك."],
  ["SOP", "The written way to do a piece of work.", "SOP", "الطريقة المكتوبة لأداء العمل."],
  ["Issue", "One edition of a document: issue 01, then issue 02.", "إصدار", "نسخة من الوثيقة: الإصدار 01، ثم الإصدار 02."],
  ["Record", "The file of one case, from its start to its end.", "سجل", "ملف حالة واحدة من بدايتها إلى نهايتها."],
  ["Batch", "Packs that were made together, with one number.", "تشغيلة", "عبوات صُنعت معًا، ولها رقم واحد."],
  ["Complaint", "Somebody outside Sato is not happy with a product.", "شكوى", "شخص من خارج الشركة غير راضٍ عن منتج."],
  ["Deviation", "We did not follow our own written way.", "انحراف", "لم نتبع الطريقة المكتوبة."],
  ["CAPA", "A plan that removes the cause, so that the problem does not come back.", "CAPA", "خطة تزيل السبب حتى لا تتكرر المشكلة."],
  ["Recall", "Taking a batch back from the market.", "استرجاع", "سحب تشغيلة من السوق."],
  ["Audit", "A planned check of how a department works.", "تدقيق", "فحص مخطط لطريقة عمل إدارة."],
  ["Safety case", "A person may have been harmed by a medicine.", "حالة سلامة", "قد يكون الدواء أضر بشخص."],
  ["QPPV", "The person who answers for the safety of the medicines.", "مسؤول اليقظة الدوائية", "المسؤول عن سلامة الأدوية."],
  ["The Authority", "The Egyptian Drug Authority.", "الهيئة", "هيئة الدواء المصرية."],
  ["Access", "What a person can open and do in AEGIS.", "الصلاحيات", "ما يفتحه الشخص ويعمله في AEGIS."],
];

/** The guides of this person: one for each role they hold, the narrowest first, and an employee's last, for everyone does that too. */
export function guidesFor(user: User, manages: boolean): Guide[] {
  if (user.status !== "active") return [];
  if (has(user, "inspector")) return GUIDES.filter((g) => g.of === "inspector");
  return GUIDES.filter((g) => (g.of === "line manager" ? manages : g.of === "employee" || has(user, g.of)));
}

/** The guide by its name in the address, if it is one of this person's. */
export const guideOf = (user: User, manages: boolean, id: string): Guide | null => guidesFor(user, manages).find((g) => g.id === id) ?? null;

/** A guide in the reader's language. Whoever reads AEGIS in Arabic (GEN-16) holds only roles whose guides are written in it too. */
export const pagesIn = (guide: Guide, lang: Lang): GuidePage[] => (lang === "ar" && guide.inArabic) || guide.pages;
/** Its PDF in src/guides. */
export const guideFile = (guide: Guide, lang: Lang): string => `${guide.id}${lang === "ar" && guide.inArabic ? ".ar" : ""}.pdf`;

/** The words a PDF was printed from, as one short name: kept inside the PDF, so that a test finds one printed before its words changed. */
export const fingerprintOf = (guide: Guide, lang: Lang): string =>
  `words-${createHash("sha256").update(JSON.stringify([lang === "ar" ? guide.ar : guide.name, lang === "ar" ? guide.inArabic : guide.pages, WORDS])).digest("hex").slice(0, 16)}`;
