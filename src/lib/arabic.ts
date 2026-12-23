import { cairoDay, showDate, showTime } from "./time.ts";

/**
 * GEN-16: the pages of every employee are in Arabic, with one button that turns them into English. Quality works in English,
 * the language of its records and of the Authority's inspectors. What a person wrote, the title of a document and the
 * statement they sign stay in the language they were written in: they are the record.
 */
export type Lang = "en" | "ar";
export type Say = (en: string, ar: string) => string;
export const sayIn = (lang: Lang): Say => (en, ar) => (lang === "ar" ? ar : en);

/** A name, a code or a date inside an Arabic sentence keeps its own direction, so the words around it stay in their order. */
export const inside = (s: string | number): string => `\u2068${s}\u2069`;

const MONTHS_AR = ["يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"];
const DAYS_AR = ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"];
const DAYS_EN = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** "24 Dec 2026" or "24 ديسمبر 2026". */
export function dateIn(lang: Lang, day: string): string {
  if (lang === "en") return showDate(day);
  const [y, m, d] = day.split("-").map(Number);
  return `${d} ${MONTHS_AR[m - 1]} ${y}`;
}

/** "Thursday, 24 Dec 2026" or "الخميس، 24 ديسمبر 2026". */
export function weekdayIn(lang: Lang, day: string): string {
  const n = new Date(`${day}T12:00:00.000Z`).getUTCDay();
  return lang === "ar" ? `${DAYS_AR[n]}، ${dateIn(lang, day)}` : `${DAYS_EN[n]}, ${showDate(day)}`;
}

/** "24 Dec 2026, 14:05 Cairo time" or "24 ديسمبر 2026، 14:05". */
export function timeIn(lang: Lang, iso: string): string {
  if (lang === "en") return showTime(iso);
  return `${dateIn(lang, cairoDay(iso))}، ${showTime(iso).slice(13, 18)}`;
}

/** "3 days" in Arabic: the word follows the number. */
export function countAr(n: number, one: string, two: string, few: string, many: string): string {
  if (n === 1) return one;
  if (n === 2) return two;
  const end = n % 100;
  return `${n} ${end >= 3 && end <= 10 ? few : many}`;
}
export const daysAr = (n: number) => countAr(n, "يوم واحد", "يومين", "أيام", "يومًا");

const SAME: Record<string, string> = {
  // An audit of a person's work
  "Your work is audited. Read what is asked for": "عملك سيخضع لتدقيق. اقرأ المطلوب تجهيزه",
  "The report of the audit is approved. Read what was found": "تم اعتماد تقرير التدقيق. اقرأ ما وُجد فيه",
  "Every answer was accepted. Read the plans": "تم قبول كل الردود. اقرأ الخطط",
  "Written. Thank you.": "تم التسجيل. شكرًا.",
  "The answer is sent. Its auditor reads it now.": "تم إرسال الرد. سيقرأه المدقق الآن.",
  // Training
  "Read it and confirm": "قراءة الوثيقة ثم التوقيع عليها",
  "Read it, then take its test": "قراءة الوثيقة ثم أداء اختبارها",
  "Go on with its test": "الاختبار بدأ ولم يكتمل",
  "Take its test": "أداء الاختبار",
  "Training to complete": "تدريب مطلوب. الجودة تسجّله بعد حضوره",
  "Test passed. Sign that you have read and understood it": "تم اجتياز الاختبار. يبقى التوقيع",
  "Induction, including pharmacovigilance awareness": "التدريب التعريفي، ومعه التوعية باليقظة الدوائية",
  // Documents
  "Draft for your review": "مسودة تنتظر مراجعتك",
  "Changed since you answered. Read what changed and answer again": "تغيّرت بعد ردك. المطلوب قراءة ما تغيّر والرد من جديد",
  "Your draft to finish": "مسودتك لم تكتمل بعد",
  "Reviewed, waiting for approval": "تمت المراجعة، وتنتظر الاعتماد",
  "New document for your job, now Effective": "وثيقة جديدة لوظيفتك، وأصبحت سارية",
  // Records whose steps an employee may have
  "Finish the investigation": "إنهاء التحقيق",
  "Do the correction": "تنفيذ التصحيح",
  "Read the history of the batch": "قراءة تاريخ التشغيلة",
  "Have the sample, and write where it is kept": "استلام العينة وكتابة مكان حفظها",
  "Label it Not for sale and move it to its area": "وضع ملصق «Not for sale» ونقلها إلى منطقتها",
  "Hold the other affected stock": "حجز باقي المخزون المتأثر",
  "Suspend its sale and distribution": "وقف البيع والتوزيع",
  "Carry out the disposition, with its evidence": "تنفيذ القرار مع إرفاق ما يثبته",
  "Reconcile the quantities": "مطابقة الكميات",
  "Record how it was carried out": "تسجيل كيف تم التنفيذ",
  "List everyone who received the batch": "كتابة كل من استلم التشغيلة",
  "Trace the whole batch": "تتبّع التشغيلة كلها",
  "Notify every customer": "إبلاغ كل العملاء",
  "Tell Pharmacovigilance": "إبلاغ اليقظة الدوائية",
  "Stop promotion of the batch, and count the samples": "وقف الترويج للتشغيلة وعدّ العينات",
  "Check the delivery on the receiving form": "مراجعة الشحنة على نموذج الاستلام",
  "Have the complete batch file": "استلام ملف التشغيلة كاملًا",
  "Chase the batch file": "متابعة ملف التشغيلة",
  "Move the batch into saleable stock, on the signed certificate": "نقل التشغيلة إلى المخزون القابل للبيع بالشهادة الموقّعة",
  "Its follow-up day has come": "حان يوم المتابعة",
  "The account is locked after wrong passwords or codes. A System Administrator unlocks it": "الحساب مقفول بعد محاولات خاطئة. مسؤول النظام يفتحه",
};

Object.assign(SAME, {
  // The answers of the pages an employee works on
  "The test is open.": "تم فتح الاختبار.",
  "You have passed this test. Sign the training to complete it.": "اجتزت هذا الاختبار. يبقى أن توقّع على التدريب.",
  "Quality arranges retraining first. The test opens again once it is on record.": "ترتّب الجودة إعادة التدريب أولًا، ثم يُفتح الاختبار من جديد بعد تسجيلها.",
  "You know the answers of this test, so you do not take it.": "أنت تعرف إجابات هذا الاختبار، فلا تؤدّيه.",
  "There is no test to take here.": "لا يوجد اختبار هنا.",
  "This test is not yours.": "هذا الاختبار ليس لك.",
  "This attempt is already marked.": "تم تصحيح هذه المحاولة بالفعل.",
  "This training is already closed. A newer issue may have replaced it.": "هذا التدريب مغلق بالفعل. ربما صدر إصدار أحدث.",
  "Signed. The copy is in use, and you keep it.": "تم التوقيع. النسخة الآن مستخدمة، وهي عندك.",
  "Tick the notifications or reminders to remove.": "اختر ما تريد إزالته أولًا.",
  "Work that waits for you leaves the list when it is done. Only notifications and reminders can be removed.": "العمل المطلوب منك يخرج من القائمة عندما يتم. يمكنك إزالة الجديد والتذكيرات فقط.",
  "Please say what to remind you of.": "اكتب بماذا نذكّرك.",
  "Please give the day of the reminder.": "اختر يوم التذكير.",
  "That day has already passed.": "هذا اليوم مضى بالفعل.",
  // PC-04: what the page of a printed copy says first
  "This is a copy of the issue in use.": "هذه نسخة من الإصدار الساري.",
  "This is a copy of an old issue. Do not work from it. Hand it to Document Control.": "هذه نسخة من إصدار قديم. لا تعمل بها، وسلّمها إلى ضبط الوثائق.",
  "This copy was reported lost. Do not work from it. Hand it to Document Control.": "أُبلغ عن فقد هذه النسخة. لا تعمل بها، وسلّمها إلى ضبط الوثائق.",
  "This copy is not in use any more. Do not work from it. Hand it to Document Control.": "هذه النسخة لم تعد مستخدمة. لا تعمل بها، وسلّمها إلى ضبط الوثائق.",
  "That password is not right. Nothing was signed.": "كلمة المرور غير صحيحة. لم يتم التوقيع.",
  "This training is not yours.": "هذا التدريب ليس لك.",
  "This training is already closed.": "هذا التدريب مغلق بالفعل.",
  "This issue is no longer current.": "هذا الإصدار لم يعد ساريًا.",
  "The two new passwords are not the same.": "كلمتا المرور الجديدتان غير متطابقتين.",
  "That password is too long.": "كلمة المرور طويلة جدًا.",
  "Your AEGIS password was set": "تم إنشاء كلمة مرورك في AEGIS",
  "Choose the day the person is back, after today.": "اختر يوم العودة، بعد اليوم.",
  "Nothing of theirs is due before that day, so nothing was changed.": "لا يوجد تدريب موعده قبل هذا اليوم، فلم يتغير شيء.",
  "Only the person's line manager, or Quality, says when they are back.": "المدير المباشر أو الجودة فقط يحدد يوم العودة.",
  // AC-17: the way from Phoenix to a password
  "This way in has ended. Open AEGIS again from Phoenix.": "انتهت صلاحية هذه الصفحة. افتح AEGIS مرة أخرى من Phoenix.",
  "The two passwords are not the same.": "كلمتا المرور غير متطابقتين.",
  "Your account is locked after wrong passwords. A System Administrator unlocks it first.": "حسابك مقفول بعد محاولات خاطئة. مسؤول النظام يفتحه أولًا.",
  "AEGIS is not open to you from Phoenix yet.": "AEGIS لم يُفتح لك من Phoenix بعد.",
  "Your role sets its password with a set-up code from a System Administrator and an authenticator, not from Phoenix.": "صلاحيتك تحتاج رمزًا من مسؤول النظام وتطبيق المصادقة، وليس من Phoenix.",
  "Your role sets its password with a set-up code from a System Administrator, not from Phoenix.": "صلاحيتك تحتاج رمزًا من مسؤول النظام، وليس من Phoenix.",
  "Your password was changed. Every other session of yours was ended; this one goes on.": "تم تغيير كلمة المرور. تم الخروج من كل جهاز آخر، وهذا الجهاز كما هو.",
  "This is no longer in your list, or nobody else can do it.": "هذا لم يعد في قائمتك، أو لا يستطيع غيرك أن يفعله.",
  "Choose another person of AEGIS.": "اختر شخصًا آخر له حساب في AEGIS.",
  "Say in a few words why it is not yours.": "اكتب في كلمات قليلة لماذا ليس من عملك.",
  // DC-40: a review, on the pages of the document
  "Your review is recorded.": "تم تسجيل مراجعتك.",
  "Your review is recorded. Everyone has answered, and it went back to its author with the comments.": "تم تسجيل مراجعتك. رد الجميع، وعادت الوثيقة إلى كاتبها ومعها الملاحظات.",
  "Your review is recorded. Everyone has answered, and it goes to its signature.": "تم تسجيل مراجعتك. رد الجميع، والخطوة التالية هي التوقيع.",
  "Write your comment first.": "اكتب ملاحظتك أولًا.",
  // DC-42: what changed since they answered, beside the lines themselves
  "It is new: it was not there when you answered.": "وثيقة جديدة: لم تكن موجودة وقت ردك.",
  "Every word is the same. How it is laid out changed: a table, bold words or the size of a picture.": "الكلام كله كما هو. تغيّر الشكل فقط: جدول أو كلمات بخط عريض أو حجم صورة.",
  "Its PDF was replaced, and a PDF with no words in it cannot be compared. Read it again.": "تم تغيير ملف PDF، ولا يمكن مقارنته لأنه بلا نص. اقرأه من جديد.",
  "A comment holds 4,000 characters. Write the rest as a comment of its own.": "الملاحظة أطول من اللازم. الحد 4000 حرف. اكتب الباقي في ملاحظة أخرى.",
  "A review holds 300 comments. Send these first.": "الحد 300 ملاحظة في المراجعة الواحدة. أرسل هذه أولًا.",
  "You are not asked to review this now. Load the page again.": "هذه المراجعة لم تعد مطلوبة منك الآن. حمّل الصفحة من جديد.",
  "There is no line there. Press a line with words in it.": "لا يوجد سطر هنا. اضغط على سطر فيه كلام.",
  "This comment is not here any more. Load the page again.": "هذه الملاحظة لم تعد هنا. حمّل الصفحة من جديد.",
  "This comment was sent, so it stays as it is.": "أُرسلت هذه الملاحظة، فتبقى كما هي.",
  "This review has already been recorded.": "تم تسجيل هذه المراجعة من قبل.",
  "This issue is no longer in review.": "لم تعد هذه الوثيقة تحت المراجعة.",
  // RP-01 to RP-07: a report, and what is refused of one
  "Finished. Thank you for telling us": "انتهى. شكرًا لأنك أبلغتنا",
  "Quality answered it. Read the answer": "وصل رد الجودة",
  "Please open this page again, then send it.": "افتح هذه الصفحة مرة أخرى، ثم أرسل البلاغ.",
  "Please write what you saw or heard.": "اكتب ما رأيته أو سمعته.",
  "What you saw or heard is at most 4,000 characters.": "النص أطول من اللازم. الحد 4000 حرف.",
  "Please write what you want to add.": "اكتب ما تريد إضافته.",
  "What you want to add is at most 4,000 characters.": "النص أطول من اللازم. الحد 4000 حرف.",
  "Please choose whether anybody was unwell or hurt.": "اختر أولًا: هل تعب أحد أو أصابه ضرر؟",
  "Please name the product, or say that it is not about a product.": "اكتب اسم المنتج، أو اختر أن الأمر لا يخص منتجًا.",
  "Please give the day it happened.": "اختر يوم حدوثه.",
  "The day it happened has not come yet.": "هذا اليوم لم يأتِ بعد. اختر يوم حدوثه.",
  "That report is not in your list.": "هذا البلاغ ليس في قائمتك.",
  "Whoever sent the report adds to it, and Quality does.": "الإضافة لمن أرسل البلاغ وللجودة فقط.",
  "Please choose the photo.": "اختر الصورة.",
  "A photo is a JPEG or a PNG picture.": "الصورة يجب أن تكون JPEG أو PNG.",
  "The file is empty.": "الملف فارغ.",
  "The file is larger than 25 MB.": "الملف أكبر من 25 ميجابايت.",
  "That file is not a PNG image.": "هذا الملف ليس صورة صحيحة.",
  "That file is not a JPEG image.": "هذا الملف ليس صورة صحيحة.",
  "Say in a few words why it is not yours, or choose who it is for.": "اكتب في كلمات قليلة لماذا ليس من عملك، أو اختر لمن هو.",
  // DC-44 to DC-48: a request for an SOP, and the review of a document by the owner of its work
  "With the Quality Approver, to say whether it is needed": "عند مسؤول الاعتماد في الجودة ليقرر هل نحتاجه",
  "Agreed. With Document Control, to start it": "تمت الموافقة. عند ضبط الوثائق للبدء",
  "Its review is near. Is the work still done this way?": "اقترب موعد مراجعتها. هل ما زال العمل يتم بهذه الطريقة؟",
  "A new SOP, or the end of one, is asked for by whoever leads the people who work by it. Ask your line manager, or ask for a change to one you work by.": "يطلب الـ SOP الجديد أو الإلغاء من يقود من يعملون به. تحدث مع مديرك المباشر، أو اطلب تعديل وثيقة تعمل بها.",
  "There is no document with that code in your Navigator.": "لا توجد وثيقة بهذا الكود في قائمتك.",
  "Please give the document's title.": "اكتب الموضوع أولًا.",
  "The title is longer than 200 characters.": "العنوان أطول من 200 حرف.",
  "Say who will work by it: choose at least one department.": "اختر مَن سيعمل به: قسم واحد على الأقل.",
  "Please write what goes wrong today without it.": "اكتب المشكلة التي تحدث اليوم بدونه.",
  "Please write what should change, and why.": "اكتب ما الذي يتغيّر، ولماذا.",
  "Please write why it is no longer needed.": "اكتب لماذا لم نعد نحتاجها.",
  "Please write what you looked at to say so.": "اكتب ماذا راجعت قبل هذه الإجابة.",
  "Please choose how soon it is needed.": "اختر متى نحتاجه.",
  "Choose one of the two answers.": "اختر إحدى الإجابتين.",
  "Your answer is already recorded.": "إجابتك مسجلة بالفعل.",
  "The request is withdrawn.": "تم سحب الطلب.",
  "That request is not in your list.": "هذا الطلب ليس في قائمتك.",
  "Please give a reason for this change (at least 5 characters).": "اكتب السبب في كلمات قليلة.",
  "Recorded. A Quality Approver signs the review.": "تم التسجيل. يوقّع مسؤول الجودة على المراجعة.",
  "Something went wrong on our side. Nothing was changed. Please try again, or tell the System Administrator.": "حدث خطأ من جهتنا ولم يتغير شيء. حاول مرة أخرى، أو أبلغ مسؤول النظام.",
});

const T = "([\\s\\S]+?)";
/** The name at the start of a sentence that stands on a line of its own: it never reaches into the next line. */
const LINE = "(.+?)";
const STILL = "(?: Printed copies to hand back: (\\d+)\\.)?(?: Work still open in AEGIS: (\\d+)\\.)?";
const stillAr = (copies?: string, work?: string) => `${copies ? ` نسخ مطبوعة يجب إعادتها: ${copies}.` : ""}${work ? ` أعمال ما زالت مفتوحة في AEGIS: ${work}.` : ""}`;
const MOVED_AR: Record<string, string> = { Job: "الوظيفة", Department: "القسم", "Line manager": "المدير المباشر", "Training given": "التدريبات المطلوبة", "Training of the old job taken off": "تدريبات الوظيفة السابقة التي أُلغيت" };
/** "Job: A to B" and "Training given: 2", as a move is told. */
function movedPart(part: string): string {
  const [, what, said] = /^(.+?): (.+)$/.exec(part) ?? [, "", part];
  const [was, now] = said!.split(" to ");
  return `${MOVED_AR[what!] ?? inside(what!)}: ${now ? `من ${inside(was)} إلى ${inside(now)}` : was}.`;
}
/** Sentences with a name, a day or a number inside. The first that fits is taken. */
const SENTENCES: [string, (...m: string[]) => string][] = [
  [`With ${T}, to write the test of this issue`, (a) => `الاختبار عند ${inside(a)} لكتابته`],
  [`Not passed\\. With ${T}, to arrange your retraining`, (a) => `لم يتم الاجتياز هذه المرة. ${inside(a)} يرتّب إعادة التدريب`],
  [`Test passed\\. With ${T}, to record the day it was held`, (a) => `تم اجتياز الاختبار. يبقى أن يسجّل ${inside(a)} يوم التدريب`],
  [`Your certificate expired on ${T}\\. Passing the yearly refresher gives a new one`, (d) => `انتهت شهادتك في ${inside(d)}. اجتياز التدريب السنوي يعطي شهادة جديدة`],
  [`Your certificate expires on ${T}\\. Passing the yearly refresher gives a new one`, (d) => `تنتهي شهادتك في ${inside(d)}. اجتياز التدريب السنوي يعطي شهادة جديدة`],
  [`Issue (\\d+) is now Effective`, (n) => `الإصدار ${inside(n)} أصبح ساريًا`],
  [`${T} asked for changes\\. (\\d+) comments? to answer, then send it back`, (a, n) => `تعديلات مطلوبة من ${inside(a)}. المطلوب الرد على ${countAr(Number(n), "ملاحظة واحدة", "ملاحظتين", "ملاحظات", "ملاحظة")}، ثم إعادتها للمراجعة`],
  [`${T} asked for changes\\. Make them or answer, then send it back`, (a) => `تعديلات مطلوبة من ${inside(a)}. المطلوب تنفيذها أو الرد عليها، ثم إعادة الإرسال`],
  [`With ${T}, to send for review`, (a) => `عند ${inside(a)} لإرسالها للمراجعة`],
  [`With ${T}, to send it again: it changed after its review`, (a) => `عند ${inside(a)} لإعادة إرسالها: تغيّرت بعد المراجعة`],
  [`In review with ${T}`, (a) => `قيد المراجعة عند ${inside(a)}`],
  [`The paper of ${T} is to be made again, then its reviewers can answer`, (a) => `يلزم إعادة تجهيز ورقة ${inside(a)} ليتمكن المراجعون من الرد`],
  // DC-40: what is refused of a comment or an answer
  [`${T} was changed while you read it\\. Load the page again: your comment stays in this browser until you do\\.`, (c) => `تغيّرت ${inside(c)} أثناء قراءتك. حمّل الصفحة من جديد: ملاحظتك محفوظة في هذا المتصفح.`],
  [`${T} was changed after you opened it, so your answer was not recorded\\. Read it as it is now, then answer\\.`, (c) => `تغيّرت ${inside(c)} بعد أن فتحتها، فلم يُسجَّل ردك. اقرأها كما هي الآن ثم اكتب ردك.`],
  [`${T} was changed after its paper was made\\. Its paper is made again first, from the document's page\\.`, (c) => `تغيّرت ${inside(c)} بعد إعداد نسختها الورقية. تُعد النسخة من جديد أولًا من صفحة الوثيقة.`],
  [`You wrote (\\d+) comments?\\. Send (?:it|them), or delete (?:it|them) first\\.`, (n) => `كتبت ${countAr(Number(n), "ملاحظة واحدة", "ملاحظتين", "ملاحظات", "ملاحظة")}. أرسلها، أو احذفها أولًا.`],
  // RP-07: what a person reads of what they reported
  ["With Quality, to read it", () => "عند الجودة لقراءته"],
  [`With ${T}, to read it`, (a) => `عند ${inside(a)} لقراءته`],
  [`With ${T}, who follows it to its end`, (a) => `عند ${inside(a)} للمتابعة حتى نهايته`],
  [`${T} is looking into it`, (a) => `يبحثه ${inside(a)}`],
  [`(RPT-\\d{4}-\\d+) (.+)`, (no, what) => `${inside(no)} ${inside(what)}`],
  [`With ${T}, to answer your feedback`, (a) => `ملاحظتك عند ${inside(a)} للرد عليها`],
  [`${T} answered your feedback`, (a) => `وصل رد ${inside(a)} على ملاحظتك`],
  [`Sign that you have printed (.+)`, (c) => `التوقيع باستلام النسخة المطبوعة (${inside(c)})`],
  [`Hand printed (.+) back to Document Control\\. Do not work from it`, (c) => `إعادة النسخة المطبوعة (${inside(c)}) إلى ضبط الوثائق، وعدم العمل بها`],
  [`Confirm the access of (\\d+) (?:person|people)`, (n) => `تأكيد صلاحيات ${countAr(Number(n), "شخص واحد", "شخصين", "أشخاص", "شخصًا")} في فريقك`],
  [`${T} cannot sign in`, (a) => `${inside(a)} لا يمكنه الدخول`],
  [`You raised it\\. ${T} handles it`, (a) => `هذا بلاغك، ويتابعه ${inside(a)}`],
  [`Assess it: ${T}`, (a) => `كتابة تأثير التغيير على: ${inside(a)}`],
  [`Answer ${T}: its cause, and what else it may affect`, (a) => `الرد على ${inside(a)}: السبب، وما الذي قد يتأثر أيضًا`],
  [`You are in its team\\. Say that you have no part in the work: ${T}`, (a) => `أنت ضمن فريق التدقيق. المطلوب تأكيد أنه لا علاقة لك بالعمل محل التدقيق: ${inside(a)}`],
  [`Being assessed by ${T}`, (a) => `تقييم أثره عند ${inside(a)}`],
  [`You wrote (\\d+) comments?\\. Read on, then send your answer`, (n) => `كتبت ${countAr(Number(n), "ملاحظة واحدة", "ملاحظتين", "ملاحظات", "ملاحظة")}. أكمل القراءة ثم أرسل ردك`],
  [`Its title was “${T}”\\. It is “${T}” now\\.`, (was, is) => `كان عنوانها «${inside(was)}»، وأصبح «${inside(is)}».`],
  [`Its line in the change history was “${T}”\\. It is “${T}” now\\.`, (was, is) => `كان سطرها في سجل التغييرات «${inside(was)}»، وأصبح «${inside(is)}».`],
  // A step of Quality has no Arabic: whoever waits for it reads who has it, never half a sentence in another language.
  [`With ${T}: ${T}`, (a, b) => { const step = arabicOf(b.charAt(0).toUpperCase() + b.slice(1)); return `عند ${inside(a)}${step ? `: ${step}` : ""}`; }],
  [`With ${T} too, until one of you does it`, (a) => `عند ${inside(a)} أيضًا، حتى ينهيه أحدكما`],
  [`You said it is not yours: ${T}`, (r) => `قلت إنه ليس من عملك: ${inside(r)}`],
  [`You passed it on: ${T}`, (r) => `أحلته إلى غيرك: ${inside(r)}`],
  [`${T} sent it back to you: ${T}`, (a, r) => `أعاده ${inside(a)} إليك: ${inside(r)}`],
  [`From ${T}: ${T}`, (a, r) => `من ${inside(a)}: ${inside(r)}`],
  [`${T} says it is not theirs\\. Give it to the right person, or send it back`, (a) => `يقول ${inside(a)} إنه ليس من عمله. أعطه لصاحبه، أو أعده إليه`],
  [`(\\d+) items? removed from your list\\.`, (n) => (n === "1" ? "تمت إزالته من قائمتك." : `تمت إزالة ${countAr(Number(n), "شيء واحد", "شيئين", "أشياء", "شيئًا")} من قائمتك.`)],
  [`Passed with (\\d+)%\\.`, (n) => `تم الاجتياز بنسبة ${n}%.`],
  [`Not passed: (\\d+)%\\.`, (n) => `لم يتم الاجتياز: ${n}%.`],
  [`Please answer question ([\\d, ]+)\\. Nothing was marked\\.`, (n) => `لم تُجب عن السؤال: ${inside(n)}. لم يتم التصحيح بعد.`],
  [`Question (\\d+) takes one answer\\. Nothing was marked\\.`, (n) => `السؤال ${n} له إجابة واحدة. لم يتم التصحيح بعد.`],
  [`A password needs at least (\\d+) characters\\.`, (n) => `كلمة المرور ${n} حرفًا على الأقل.`],
  [`${T} cannot do this work\\. Choose one of the names shown\\.`, (a) => `لا يستطيع ${inside(a)} أن يفعل هذا. اختر من الأسماء المعروضة.`],
  [`Overdue SOP training in your team, ${T}`, (d) => `تدريب متأخر في فريقك، ${inside(d)}`],
  // What a line manager is told of their team, one line for each person (TR-09, SL-07). Each is read alone.
  [`${LINE}: (.+), due (\\d{4}-\\d\\d-\\d\\d)`, (who, what, day) => `${inside(who)}: ${arabicOf(what) ?? inside(what)}، كان موعده ${dateIn("ar", day)}`],
  [`Staff changes, ${T}`, (d) => `تغييرات في فريقك، ${inside(d)}`],
  [`${LINE} joined as (.+)\\. Training given: (\\d+)\\.`, (who, job, n) => `انضمام ${inside(who)} إلى فريقك، الوظيفة: ${inside(job)}. التدريبات المطلوبة: ${n}.`],
  [`${LINE} moved\\. (.+)\\.`, (who, what) => `انتقال ${inside(who)}. ${what.split(/\. (?=Job: |Department: |Line manager: |Training )/).map(movedPart).join(" ")}`],
  [`${LINE} leaves on (\\d+ \\w+ \\d{4})\\.${STILL}`, (who, day, copies, work) => `آخر يوم عمل: ${inside(who)}، ${inside(day)}.${stillAr(copies, work)}`],
  [`${LINE} is staying: the leaving day was taken back\\.`, (who) => `أُلغي ترك العمل: ${inside(who)} مستمر معكم.`],
  [`${LINE} has left(?:, on (\\d+ \\w+ \\d{4}))?\\. The account is closed\\.${STILL}`, (who, day, copies, work) => `ترك العمل: ${inside(who)}${day ? `، ${inside(day)}` : ""}. أُغلق الحساب.${stillAr(copies, work)}`],
  // AC-17: a password chosen from Phoenix
  [`A password was set from Phoenix: ${T}`, (who) => `كلمة مرور جديدة من Phoenix: ${inside(who)}`],
  [`${LINE} chose their AEGIS password from Phoenix on ${T}\\. If that looks wrong to you, tell Quality at once\\.`, (who, at) => `أُنشئت كلمة مرور AEGIS لحساب ${inside(who)} من Phoenix في ${inside(at)}. إن بدا لك ذلك غريبًا، فأبلغ الجودة فورًا.`],
  [`Your AEGIS password was set on ${T} from Phoenix\\. Every other session of yours was ended\\. If you did not set it yourself, tell Quality at once\\.`, (at) => `أُنشئت كلمة مرور لحسابك من Phoenix في ${inside(at)}، وتم الخروج من كل جهاز آخر. إن لم تكن أنت من فعل ذلك، فأبلغ الجودة فورًا.`],
  // DC-44 to DC-48: a request for an SOP
  [`(REQ-\\d{4}-\\d+) A new SOP: ${T}`, (no, what) => `${inside(no)} طلب SOP جديد: ${inside(what)}`],
  [`(REQ-\\d{4}-\\d+) A change to ${T}`, (no, what) => `${inside(no)} طلب تعديل ${inside(what)}`],
  [`(REQ-\\d{4}-\\d+) Cancel ${T}`, (no, what) => `${inside(no)} طلب إلغاء ${inside(what)}`],
  [`With ${T}, to say whether it is needed`, (a) => `عند ${inside(a)} ليقرر هل نحتاجه`],
  [`Agreed\\. With ${T}, to start it`, (a) => `تمت الموافقة. عند ${inside(a)} للبدء`],
  [`${T} says it is not needed: ${T}`, (a, why) => `رد ${inside(a)}: لا حاجة إليه. السبب: ${inside(why)}`],
  [`Agreed\\. ${T} writes it as ${T}`, (a, code) => `تمت الموافقة. يكتبه ${inside(a)} بالكود ${inside(code)}`],
  [`(\\S+) is cancelled, as you asked`, (code) => `أُلغيت ${inside(code)} كما طلبت`],
  [`(C\\d+): Waits for ${T}\\. AEGIS reports it once that is in use and signed`, (no, sop) => `${inside(no)}: ينتظر ${inside(sop)}. يسجله AEGIS عندما يبدأ العمل به ويوقّع عليه الجميع`],
  [`(C\\d+): ${T} is in use\\. (\\d+) still to sign that they read it`, (no, sop, n) => `${inside(no)}: بدأ العمل بـ ${inside(sop)}. باقي التوقيعات: ${n}`],
  [`Recorded\\. (REQ-\\d{4}-\\d+) asks for its new issue\\.`, (no) => `تم التسجيل. الطلب ${inside(no)} يطلب إصدارها الجديد.`],
  [`${T} already asked for it: (REQ-\\d{4}-\\d+)\\.`, (a, no) => `سبق أن طلبه ${inside(a)}: ${inside(no)}.`],
  [`The cancellation of ${T} is already asked for\\.`, (code) => `طلب إلغاء ${inside(code)} موجود بالفعل.`],
  [`${T} is not in use yet\\. Tell its author what should be different\\.`, (code) => `لم يبدأ العمل بـ ${inside(code)} بعد. أبلغ كاتبها بما يجب أن يتغيّر.`],
  [`Near this one: ${T}\\. If one of them covers it, ask for a change there\\. If none does, say so and send it again\\.`, (list) => `وثائق قريبة من طلبك: ${inside(list)}. إن كانت إحداها تكفي فاطلب تعديلها، وإلا فاختر أنها لا تكفي وأرسل مرة أخرى.`],
  // TR-25
  [`${LINE} is back on ${T}\\. Training moved to that day: (\\d+)\\.`, (who, day, n) => `عودة ${inside(who)}: ${inside(day)}. التدريبات التي انتقل موعدها إلى هذا اليوم: ${n}.`],
  [`The day is at most (\\d+) days from today\\. For a longer leave, speak to Quality\\.`, (n) => `أقصى مدة ${n} يومًا من اليوم. للإجازة الأطول، تواصل مع الجودة.`],
];
const WITH = SENTENCES.map(([p, f]) => [new RegExp(`^${p}$`), f] as const);

/** The Arabic of a sentence AEGIS writes, or null when it has none and is shown as it is. */
export function arabicOf(en: string): string | null {
  const said = en.trim();
  if (Object.hasOwn(SAME, said)) return SAME[said];
  for (const [p, f] of WITH) {
    const m = p.exec(said);
    if (m) return f(...m.slice(1));
  }
  // A notice of several lines, each a sentence of its own.
  const lines = said.split("\n");
  if (lines.length < 2) return null;
  const each = lines.map(arabicOf);
  return each.some(Boolean) ? each.map((ar, i) => ar ?? inside(lines[i])).join("\n") : null;
}

/** Where an issue stands. */
export const STATUS_AR: Record<string, string> = { effective: "سارية", approved: "معتمدة، ولم يبدأ العمل بها", in_review: "تحت المراجعة", draft: "مسودة", obsolete: "قديمة", cancelled: "ملغاة" };

/** The words on the button of a piece of work. */
export const VERBS_AR: Record<string, string> = {
  Open: "فتح", Review: "مراجعة", Write: "كتابة", Send: "إرسال", Sign: "توقيع", "Sign for it": "توقيع الاستلام", "Read and sign": "قراءة وتوقيع", "Take the test": "بدء الاختبار",
  "Go on with the test": "متابعة الاختبار", Assess: "تقييم", Confirm: "تأكيد", Answer: "رد", Done: "تم", Decide: "قرار", Collect: "استلام",
};
