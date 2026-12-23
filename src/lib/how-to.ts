import { canRaise } from "./issue-workflow.ts";
import { can, has, isPv, type User } from "./users.ts";

/**
 * GEN-06: the everyday tasks, step by step, in English and in Arabic. The words in «» are the words on the screen. On the
 * pages that are Arabic for an employee (GEN-16) a button has two names, «Read and sign|قراءة وتوقيع»: the reader is shown
 * the one that is on their own screen. A step that changes on a screen is changed here in the same release.
 */
export type HowTo = {
  id: string; href: string; en: string; ar: string; steps: { en: string; ar: string }[]; for?: (user: User) => boolean;
  /** The kind of Home item this task is. When one waits for this person, «Go there» opens it rather than the general place. */
  waiting?: string;
  /** Only for whoever has people of their own, or keeps the training of everyone. */
  team?: true;
};

const controller = (u: User) => can(u, "manageDocuments");
const copier = (u: User) => can(u, "manageCopies");
const staff = (u: User) => !has(u, "inspector");

export const HOW_TO: HowTo[] = [
  {
    id: "new-sop", href: "/documents/new", en: "Write a new SOP with its forms", ar: "إنشاء تعليمة جديدة مع نماذجها", for: controller,
    steps: [
      { en: "On «Documents», press «Write a new SOP».", ar: "من «Documents» اضغط «Write a new SOP»." },
      { en: "Choose the department and write the title. Write the title of each form on its own line.", ar: "اختر الإدارة واكتب عنوان التعليمة، ثم اكتب عنوان كل نموذج في سطر وحده." },
      { en: "Give the date the request (QAS001-F01) was signed and press «Start writing». AEGIS gives every code and links the forms to the SOP.", ar: "أدخل تاريخ توقيع الطلب (QAS001-F01) واضغط «Start writing». يعطي النظام الأكواد كلها ويربط النماذج بالتعليمة." },
      { en: "Is the SOP already in a file (Word, PDF, a scan or a photo, Excel, PowerPoint)? Press «Read a file», choose it and press «Read the file». Compare the list under it with the file, then press «Save».", ar: "لو التعليمة موجودة في ملف (Word أو PDF أو صورة أو سكان أو Excel أو PowerPoint)، اضغط «Read a file» واختر الملف واضغط «Read the file». راجع القائمة اللي تحته مع الملف، وبعدها اضغط «Save»." },
      { en: "Write on the page as it will be printed, in English. AEGIS writes every number and keeps every word while you type; «Save» makes a version of it. What you copy from Word is pasted with its headings, lists, tables and pictures.", ar: "اكتب على الصفحة كما ستُطبع، بالإنجليزية. يكتب النظام كل الأرقام ويحفظ كل كلمة وأنت تكتب، وزر «Save» يجعلها نسخة محفوظة. والمنسوخ من Word يُلصق بعناوينه وقوائمه وجداوله وصوره." },
      { en: "Press «To finish» to see what is not complete, and where it is. When nothing is left that stops the review, press the code of the SOP at the top of the page. The next step is there.", ar: "اضغط «To finish» لترى ما لم يكتمل ومكانه. وعندما لا يبقى ما يمنع المراجعة، اضغط كود التعليمة في أعلى الصفحة، وستجد الخطوة التالية هناك." },
      { en: "Press «Write it in AEGIS» beside each form. If a form is already written in Word, press «Read a file» there and choose it, compare it with the file and press «Save».", ar: "اضغط «Write it in AEGIS» بجانب كل نموذج. ولو النموذج مكتوب على Word، اضغط «Read a file» هناك واختره، ثم قارنه بالملف واضغط «Save»." },
      { en: "Tick who reviews it and press «Send for review». The forms go with the SOP.", ar: "حدّد من سيراجعها واضغط «Send for review». النماذج تذهب مع التعليمة." },
    ],
  },
  {
    id: "sign", href: "/documents", waiting: "approve", en: "Have a reviewed SOP signed", ar: "توقيع التعليمة بعد المراجعة واعتمادها", for: controller,
    steps: [
      { en: "When the reviewers have answered, the SOP is on your Home. Press «Sign and scan».", ar: "بعد رد المراجعين تظهر التعليمة في صفحتك الرئيسية. اضغط «Sign and scan»." },
      { en: "Print the SOP and its forms. The author, the reviewers and the Quality Approver sign by hand.", ar: "اطبع التعليمة ونماذجها، ويوقّع عليها بخط اليد المُعِدّ والمراجعون ومسؤول اعتماد الجودة." },
      { en: "Scan the signed paper as one file and attach it. Give who approved it, the day it was signed and the day it starts.", ar: "امسح الأصل الموقّع ضوئيًا في ملف واحد وأرفقه، ثم حدّد من اعتمدها وتاريخ التوقيع وتاريخ بدء العمل بها." },
      { en: "Press «Record the approval». On its day AEGIS makes the SOP and its forms Effective.", ar: "اضغط «Record the approval». في تاريخها يجعل النظام التعليمة ونماذجها سارية." },
    ],
  },
  {
    id: "new-form", href: "/documents/new?type=Form", en: "Add a form to an SOP already in use", ar: "إضافة نموذج إلى تعليمة سارية", for: controller,
    steps: [
      { en: "On «Documents», press «Write a new SOP» and change «What is it?» to Form.", ar: "من «Documents» اضغط «Write a new SOP» وغيّر «What is it?» إلى Form." },
      { en: "Choose the SOP it belongs to, write its title and press the button.", ar: "اختر التعليمة التي يتبعها، واكتب عنوانه، ثم اضغط الزر." },
      { en: "Attach its PDF and send it for review.", ar: "أرفق ملف PDF الخاص به وأرسله للمراجعة." },
    ],
  },
  {
    id: "decide-request", href: "/documents/requests", waiting: "req-decide", en: "Decide a request for an SOP", ar: "القرار في طلب SOP", for: (u) => controller(u) || can(u, "approveQuality"),
    steps: [
      { en: "It is on the Home of the Quality Approver. Press «Read and decide».", ar: "تجده في الصفحة الرئيسية لمسؤول اعتماد الجودة. اضغط «Read and decide»." },
      { en: "Read who asked and why, and what Sato has near it, at the side. Press «Print form QAS001-F01» and sign it by hand, once.", ar: "اقرأ من طلب ولماذا، وما لدينا قريبًا منه على الجانب. اضغط «Print form QAS001-F01» ووقّع عليه بخط اليد مرة واحدة." },
      { en: "Choose the answer, attach the scan of the signed form and press «Record the decision». A no needs its reason: whoever asked reads it.", ar: "اختر الإجابة، وأرفق صورة النموذج الموقّع، واضغط «Record the decision». الرفض يحتاج سببًا يقرؤه صاحب الطلب." },
      { en: "Document Control may record it for the approver who signed, and names them under «Signed by». Only the approver ends a document.", ar: "يمكن لضبط الوثائق تسجيله عن المسؤول الذي وقّع، ويحدد اسمه تحت «Signed by». أما إلغاء وثيقة فيسجله المسؤول نفسه فقط." },
    ],
  },
  {
    id: "change-sop", href: "/documents/requests", waiting: "req-start", en: "Start a request that was agreed: a new SOP, or a change to one", ar: "بدء طلب تمت الموافقة عليه: SOP جديد أو تعديل", for: controller,
    steps: [
      { en: "It is on your Home. Press «Start it».", ar: "تجده في صفحتك الرئيسية. اضغط «Start it»." },
      { en: "Look at who writes it and, under «Filled in for you», at the rest. When it came from a CAPA or a change, attach its signed form first.", ar: "راجع من سيكتبه، وباقي البيانات تحت «Filled in for you». وإذا جاء من CAPA أو تغيير، فأرفق النموذج الموقّع أولًا." },
      { en: "Press the button under it. A new SOP gets its code; a change opens the next issue, or is added to the one on its way with «Add it to that issue».", ar: "اضغط الزر الموجود تحته. يأخذ الجديد كوده، ويفتح التعديل الإصدار التالي، أو يضاف إلى الإصدار الجاري إعداده بزر «Add it to that issue»." },
      { en: "From here it is written, reviewed and signed like any other. Staff keep using the issue in use until the new one starts.", ar: "بعد ذلك يُكتب ويُراجع ويُوقّع مثل غيره. يظل العمل بالإصدار الساري حتى يبدأ الجديد." },
    ],
  },
  {
    id: "copy", href: "/documents/copies", en: "Give a printed copy of an SOP", ar: "تسليم نسخة مطبوعة مرقّمة من تعليمة", for: copier,
    steps: [
      { en: "Open the SOP and press «Print a numbered copy».", ar: "افتح التعليمة واضغط «Print a numbered copy»." },
      { en: "Choose who keeps it and where, and press «Give it the next number».", ar: "اختر من يحتفظ بها ومكانها، ثم اضغط «Give it the next number»." },
      { en: "Press «Print the copy», then «Open the stamped paper», and print it. The blue stamp and the number are on every page.", ar: "اضغط «Print the copy» ثم «Open the stamped paper» واطبعها. الختم الأزرق ورقم النسخة على كل صفحة." },
      { en: "Give the paper to the person. They sign for it on their Home.", ar: "سلّم الورق للشخص، فيوقّع باستلامه من صفحته الرئيسية." },
    ],
  },
  {
    id: "old-copies", href: "/documents/copies?view=collect", en: "Change the printed copies when a new issue starts", ar: "استبدال النسخ المطبوعة عند بدء إصدار جديد", for: copier,
    steps: [
      { en: "When a new issue starts, it is on your Home. Press «Print».", ar: "عند بدء إصدار جديد تجده في صفحتك الرئيسية. اضغط «Print»." },
      { en: "Press the button that gives every place its copy, then print them all together.", ar: "اضغط الزر الذي يعطي كل مكان نسخته، ثم اطبعها كلها معًا." },
      { en: "Give each person the new copy and take the old one back. Press «Record that they are back».", ar: "سلّم كل شخص النسخة الجديدة واستلم القديمة، ثم اضغط «Record that they are back»." },
      { en: "With a scanner, press «Scan papers that came back» instead and scan the code in the blue stamp of each old paper. AEGIS lists the copies still out.", ar: "إن كان معك قارئ أكواد، اضغط «Scan papers that came back» بدلًا من ذلك وامسح الكود الموجود في الختم الأزرق على كل ورقة قديمة. يعرض النظام النسخ التي لم تُسترجع بعد." },
      { en: "Shred the old copies and press «Record that they are destroyed».", ar: "أتلف النسخ القديمة بالتقطيع، ثم اضغط «Record that they are destroyed»." },
    ],
  },
  {
    id: "review", href: "/", waiting: "review", en: "Review a draft", ar: "مراجعة مسودة", for: (u) => has(u, "reviewer", "quality_approver", "document_controller"),
    steps: [
      { en: "It is on your Home. Press «Review».", ar: "تجدها في صفحتك الرئيسية. اضغط «Review|مراجعة»." },
      { en: "Read it on its pages. To comment on a line, press the line and write beside it. For the whole document, press «On the whole document».", ar: "اقرأها على صفحاتها. لكتابة ملاحظة على سطر، اضغط على السطر واكتب بجانبه. ولملاحظة على الوثيقة كلها اضغط «On the whole document|على الوثيقة كلها»." },
      { en: "Its forms are at the top of the page, after «Reviewed with it:». Read each one the same way.", ar: "نماذجها في أعلى الصفحة بعد «Reviewed with it:|تُراجع معها:». اقرأ كل نموذج بالطريقة نفسها." },
      { en: "Your comments are saved as you write, and nobody reads them before you send them. Press «Send my comments», or «I have no comments». One answer goes for all of it.", ar: "ملاحظاتك تُحفظ أولًا بأول، ولا يقرؤها أحد قبل أن ترسلها. اضغط «Send my comments|إرسال ملاحظاتي»، أو «I have no comments|لا توجد ملاحظات». رد واحد يكفي للوثيقة ونماذجها." },
      { en: "If it comes to you again, the page opens on «What changed»: what was done about each of your comments, and what else changed. «The whole text» is one press away.", ar: "إذا عادت إليك مرة أخرى، تفتح الصفحة على «What changed|ما تغيّر»: ما تم في كل ملاحظة، وما تغيّر غيرها. وللنص كاملًا اضغط «The whole text|النص كله»." },
    ],
  },
  {
    id: "answer", href: "/documents", waiting: "comments", en: "Answer the comments of the reviewers", ar: "الرد على ملاحظات المراجعين", for: controller,
    steps: [
      { en: "It is on your Home. Press «Answer», then «Answer the comments on the page».", ar: "تجدها في صفحتك الرئيسية. اضغط «Answer»، ثم «Answer the comments on the page»." },
      { en: "Each comment stands beside its line. Change the line and press «Changed», or press «No change, because…» and write why.", ar: "كل ملاحظة تقف بجانب سطرها. عدّل السطر ثم اضغط «Changed»، أو اضغط «No change, because…» واكتب السبب." },
      { en: "When every comment is answered, press «Send back to the reviewer». AEGIS makes the paper again, and the same people read what changed.", ar: "بعد الرد على كل الملاحظات اضغط «Send back to the reviewer». يعد النظام النسخة الورقية من جديد، ويقرأ نفس المراجعين ما تغيّر." },
    ],
  },
  {
    id: "read", href: "/training", en: "Read and sign an SOP", ar: "قراءة تعليمة والتوقيع عليها",
    steps: [
      { en: "It is on your Home. Press «Read and sign».", ar: "تجدها في صفحتك الرئيسية. اضغط «Read and sign|قراءة وتوقيع»." },
      { en: "Open the document and read it. Take its test if it has one.", ar: "افتح المستند واقرأه، وأجب عن اختباره إن وُجد." },
      { en: "Confirm with your own password. It is your signature: never sign for anybody else.", ar: "أكّد بكلمة المرور الخاصة بك. هذا توقيعك، فلا توقّع عن أحد غيرك." },
    ],
  },
  {
    id: "not-mine", href: "/", en: "Say that something is not yours", ar: "شيء في قائمتك ليس من عملك", for: staff,
    steps: [
      { en: "Under it on Home, press «Not mine».", ar: "تحته في صفحتك الرئيسية اضغط «Not mine|ليس من عملي»." },
      { en: "Say in a few words why it is not yours, and whose it is if you know. Where several people may do it, choose one of them.", ar: "اكتب في كلمات قليلة لماذا ليس من عملك، ولمن هو إن كنت تعرف. وإن كان يستطيعه أكثر من شخص، فاختر أحدهم." },
      { en: "It leaves your list and goes to that person, or to the one who gives it to the right person. Until somebody takes it, it is still open and its due day stands. Whose signature is on your paper only you can say, so that has no such button.", ar: "يخرج من قائمتك ويذهب إلى من اخترته، أو إلى من يعطيه لصاحبه. ويبقى مفتوحًا وموعده كما هو إلى أن يأخذه أحد. أما لمن التوقيع الذي على ورقتك فلا يجيب عنه غيرك، ولذلك ليس تحته هذا الزر." },
    ],
  },
  {
    id: "leave", href: "/training", en: "Say that somebody in your team is on leave", ar: "أحد أعضاء فريقك في إجازة", team: true,
    steps: [
      { en: "On «Training», open «Somebody is on leave».", ar: "في «Training|التدريب» افتح «Somebody is on leave|أحد أعضاء الفريق في إجازة»." },
      { en: "Choose the person and the day they are back at work, and press «Save».", ar: "اختر الاسم ويوم العودة إلى العمل، واضغط «Save|حفظ»." },
      { en: "What was due before that day is due on it. The first day stays in their record, with your name.", ar: "ما كان موعده قبل هذا اليوم يصبح موعده يوم العودة. ويبقى الموعد الأول في سجل الشخص، ومعه اسمك." },
    ],
  },
  {
    id: "find", href: "/documents", en: "Find an SOP or a form", ar: "البحث عن تعليمة أو نموذج",
    steps: [
      { en: "On «Documents», type its code, its title or words inside it, and press «Find».", ar: "في «Documents|الوثائق» اكتب الكود أو العنوان أو كلمات من داخل المستند، واضغط «Find|بحث»." },
      { en: "Press its code. The page of the document opens, and it is read there.", ar: "اضغط على الكود. تفتح صفحة المستند، وتقرأه فيها." },
    ],
  },
  {
    id: "ask-sop", href: "/documents/ask", en: "Ask for an SOP, or for a change to one", ar: "طلب SOP جديد أو تعديل وثيقة", for: canRaise,
    steps: [
      { en: "To change a document you work by, open it and press «Ask for a change». Whoever leads people asks for a new one: press «Ask for an SOP» on «Documents».", ar: "لتعديل وثيقة تعمل بها، افتحها واضغط «Ask for a change|طلب تعديل». والوثيقة الجديدة يطلبها من يقود فريقًا: اضغط «Ask for an SOP|طلب SOP» في «Documents|الوثائق»." },
      { en: "Answer the questions in your own words, in Arabic or in English. If a document near it covers it, press «It covers this: ask for a change to it». If none does, tick «None of these covers it».", ar: "أجب عن الأسئلة بكلماتك، بالعربي أو بالإنجليزي. إن كانت وثيقة قريبة تكفي، فاضغط «It covers this: ask for a change to it|تكفي: اطلب تعديلها». وإلا فاختر «None of these covers it|لا تكفي أي واحدة منها»." },
      { en: "Press «Send it to Quality». Your Home shows who has it, then the answer.", ar: "اضغط «Send it to Quality|إرسال إلى الجودة». صفحتك الرئيسية تبيّن عند من هو الآن، ثم الرد." },
    ],
  },
  {
    id: "own-review", href: "/documents", waiting: "periodic-owner", en: "Answer the review of a document whose work is yours", ar: "الرد على مراجعة وثيقة عملها من مسؤوليتك", for: canRaise,
    steps: [
      { en: "Sixty days before its review it is on your Home. Press «Answer» and read the document once more.", ar: "قبل موعد المراجعة بستين يومًا تجدها في صفحتك الرئيسية. اضغط «Answer|رد» واقرأ الوثيقة مرة أخرى." },
      { en: "Choose «Yes, it is still right» or «No, something changed», and write what you looked at or what should change.", ar: "اختر «Yes, it is still right|نعم، ما زالت صحيحة» أو «No, something changed|لا، تغيّر شيء»، واكتب ماذا راجعت أو ما الذي يتغيّر." },
      { en: "Press «Send your answer». A Quality Approver signs the review, or your words ask for the new issue.", ar: "اضغط «Send your answer|إرسال الإجابة». يوقّع مسؤول الجودة على المراجعة، أو يطلب كلامك الإصدار الجديد." },
    ],
  },
  {
    id: "my-copy", href: "/documents/copies", en: "Sign for a printed copy you keep", ar: "استلام نسخة مطبوعة تحتفظ بها", for: staff,
    steps: [
      { en: "When the paper is in your hands, press «Sign for it» on your Home and enter your own password.", ar: "عندما يصبح الورق في يدك اضغط «Sign for it|توقيع الاستلام» في صفحتك الرئيسية وأدخل كلمة المرور الخاصة بك." },
      { en: "Before you work from any printed copy, scan its code with your phone. Green means it is the issue in use.", ar: "قبل العمل بأي نسخة مطبوعة امسح الكود بهاتفك. الأخضر يعني أنها الإصدار الساري." },
      { en: "When a new issue starts, hand the old copy back to Document Control. Never photocopy it.", ar: "عند بدء إصدار جديد سلّم النسخة القديمة إلى ضبط الوثائق. لا تصوّرها أبدًا." },
    ],
  },
  {
    id: "report", href: "/report", en: "Report anything that went wrong", ar: "الإبلاغ عن أي شيء غير مضبوط", for: canRaise,
    steps: [
      { en: "Make it safe first. Bad stock in your hands: set it apart, with a label that says Not for sale. A mistake at work: stop the work.", ar: "أولًا امنع الضرر. منتج غير سليم عندك: اعزله وضع عليه ملصقًا يمنع بيعه. خطأ في العمل: أوقف العمل." },
      { en: "A complaint, a damaged pack, a mistake at work, a patient who was unwell: press «Report it», on every page. You do not need to know what kind of problem it is.", ar: "شكوى، أو عبوة تالفة، أو خطأ في العمل، أو مريض تعب: اضغط «Report it|إبلاغ» من أي صفحة. لا يلزم أن تعرف نوع المشكلة." },
      { en: "Say in your own words what you saw or heard, in Arabic or in English. Add a photo of the pack if you can. Never write a patient's name.", ar: "اكتب بكلماتك ما رأيته أو سمعته، بالعربي أو بالإنجليزي. أضف صورة للعبوة إن أمكن. لا تكتب اسم أي مريض." },
      { en: "Say whether anyone was unwell or hurt. If the answer is yes, or you are not sure, Pharmacovigilance has it the moment you send it.", ar: "اختر هل تعب أحد أو أصابه ضرر. إن كانت الإجابة نعم، أو كنت غير متأكد، يصل البلاغ إلى اليقظة الدوائية لحظة إرساله." },
      { en: "Name the product with the batch on the pack, and the day and the place. Press «Send it», the same day.", ar: "اكتب المنتج ورقم التشغيلة من على العبوة، ويوم حدوثه ومكانه. اضغط «Send it|إرسال» في اليوم نفسه." },
      { en: "Give the number to whoever told you. Home shows who has it now, under «What you reported», and the answer when there is one.", ar: "أعطِ رقم البلاغ لمن أبلغك. صفحتك الرئيسية تبيّن عند من هو الآن، تحت «What you reported|ما أبلغت عنه»، ثم الرد عندما يصل." },
    ],
  },
  {
    id: "forgot", href: "/", en: "Add something you forgot to a report", ar: "إضافة شيء نسيته إلى بلاغ", for: canRaise,
    steps: [
      { en: "On Home, under «What you reported», press the report.", ar: "في صفحتك الرئيسية، تحت «What you reported|ما أبلغت عنه»، اضغط على البلاغ." },
      { en: "Press «I forgot something», write it and press «Add it». What you sent first stays as it was.", ar: "اضغط «I forgot something|نسيت شيئًا» واكتبه، ثم اضغط «Add it|إضافة». ما أرسلته أولًا يبقى كما هو." },
    ],
  },
  {
    id: "sort-report", href: "/reports", waiting: "report-sort", en: "Sort a report", ar: "فرز بلاغ", for: (u) => can(u, "manageIssues"),
    steps: [
      { en: "It is on your Home, the same working day. Press «Sort it».", ar: "تجده في صفحتك الرئيسية في يوم العمل نفسه. اضغط «Sort it»." },
      { en: "Give three answers: what it is, how serious, and who follows it. AEGIS suggests the first, and you decide.", ar: "أجب عن ثلاثة أسئلة: ما هو، وما درجة خطورته، ومن يتابعه. يقترح النظام الأول، والقرار لك." },
      { en: "Answer the few boxes the record needs and press the button. AEGIS opens the record with the words of the report already in it, and its photo as evidence.", ar: "أكمل الخانات القليلة التي يحتاجها السجل واضغط الزر. يفتح النظام السجل وفيه كلمات البلاغ، والصورة دليل فيه." },
      { en: "It is none of these? Write the answer, and the person reads it. The same as an earlier one? Keep it with that one.", ar: "ليس أيًّا منها؟ اكتب الرد، وسيقرؤه صاحب البلاغ. تكرار لبلاغ سابق؟ ضمّه إليه." },
    ],
  },
  {
    id: "safety", href: "/safety", waiting: "safety", en: "Answer a safety question", ar: "الرد على سؤال اليقظة الدوائية", for: isPv,
    steps: [
      { en: "It is the first thing on your Home, from the minute it was sent. Press «Read and answer».", ar: "هو أول شيء في صفحتك الرئيسية من لحظة إرساله. اضغط «Read and answer»." },
      { en: "Read what was said, and call for what is missing: beside it are the four things a case needs.", ar: "اقرأ ما قيل، واتصل لتستكمل الناقص: بجانبه الأشياء الأربعة التي تحتاجها الحالة." },
      { en: "Answer whether it is a safety case, and if so whether it is serious. Sign with your own password: «Sign the answer».", ar: "أجب هل هي حالة سلامة دوائية، وإن كانت كذلك فهل هي خطيرة. وقّع بكلمة المرور الخاصة بك: «Sign the answer»." },
      { en: "Work the case in the safety database as today, and write its number here when it has one.", ar: "تابع الحالة في قاعدة بيانات السلامة كالمعتاد، واكتب رقمها هنا عندما تأخذ رقمًا." },
    ],
  },
  {
    id: "month", href: "/month", waiting: "month-sign", en: "Read and sign the page of the month", ar: "قراءة صفحة الشهر والتوقيع عليها", for: (u) => can(u, "manageIssues"),
    steps: [
      { en: "AEGIS makes it by itself on the first working day of each month. It is on the Home of the Quality Approver, who has five working days.", ar: "يجهزها النظام وحده في أول يوم عمل من كل شهر، وتجدها في الصفحة الرئيسية لمسؤول اعتماد الجودة، وأمامه خمسة أيام عمل." },
      { en: "Read «Harm and recalls» first, then «Late, and with whom». Press a figure to see what it was counted from.", ar: "اقرأ «Harm and recalls» أولًا، ثم «Late, and with whom». اضغط أي رقم لترى ما حُسب منه." },
      { en: "Write what is done about it, enter your password and press «I have reviewed the month». It is the monthly review of the complaints, the deviations, the audits and the releases as well.", ar: "اكتب ما يتم بشأنه، وأدخل كلمة المرور، واضغط «I have reviewed the month». هذا التوقيع هو أيضًا المراجعة الشهرية للشكاوى والانحرافات والتدقيق والإفراج." },
      { en: "The Chief Executive Officer has it at once. While they cannot sign in, press «Print the page», give it to them, write how, and press «Record it».", ar: "تصل فورًا إلى الرئيس التنفيذي. وإذا لم يكن له دخول إلى النظام، اضغط «Print the page» وسلّمها له واكتب كيف سُلّمت، ثم اضغط «Record it»." },
    ],
  },
  {
    id: "missing", href: "/gaps", waiting: "gaps", en: "Mend what is missing in AEGIS", ar: "استكمال ما ينقص في النظام", for: (u) => can(u, "manageIssues"),
    steps: [
      { en: "AEGIS looks every Sunday for a job title with no training, a role with no stand-in and the like. It puts one line for each kind on the Home of one person who can mend it. A role nobody holds is found the same night.", ar: "يبحث النظام كل يوم أحد عن مسمى وظيفي بلا تدريب، أو دور بلا بديل، وما يشبه ذلك، ويضع سطرًا واحدًا لكل نوع في الصفحة الرئيسية لشخص يمكنه استكماله. أما الدور الذي لا يشغله أحد فيظهر في الليلة نفسها." },
      { en: "Open it and press the link beside the line. It leads to where it is mended, and the line leaves by itself.", ar: "افتحه واضغط الرابط بجانب السطر، فيأخذك إلى مكان استكماله، ويختفي السطر وحده بعد ذلك." },
      { en: "Is it meant to be so? Press «This is intended» and write why. It does not come back.", ar: "هل هو مقصود؟ اضغط «This is intended» واكتب السبب، فلن يعود." },
    ],
  },
  {
    id: "show", href: "/inspection", en: "Show an inspector that something was done", ar: "إثبات أن شيئًا قد تم أمام مفتش", for: (u) => can(u, "manageIssues"),
    steps: [
      { en: "On «Records», press «For an inspection». Choose a document or a person and press «Show it».", ar: "من «Records» اضغط «For an inspection». اختر وثيقة أو شخصًا واضغط «Show it»." },
      { en: "Read what is missing: it is at the top, and stays in the file.", ar: "اقرأ ما ينقص: تجده في الأعلى، ويبقى مكتوبًا في الملف." },
      { en: "Press «Print it as one file». The signed papers stand behind a contents page, in one PDF that is kept as it was made.", ar: "اضغط «Print it as one file». تأتي الأوراق الموقعة خلف صفحة محتويات في ملف PDF واحد يُحفظ كما صدر." },
      { en: "Press «Give it to the Inspector» if the Inspector is to read it. Nothing is given by itself.", ar: "اضغط «Give it to the Inspector» إذا كان المفتش سيقرؤه. لا يُعطى شيء وحده." },
    ],
  },
  {
    id: "planned", href: "/navigator/deviations/new?planned=1", en: "Ask to do something differently once", ar: "طلب استثناء مؤقت", for: canRaise,
    steps: [
      { en: "Ask before it starts: press «Report it», then «Ask to do it differently once».", ar: "اطلب قبل البدء: اضغط «Report it|إبلاغ»، ثم «Ask to do it differently once|طلب استثناء مؤقت»." },
      { en: "Say what will be done differently, why, for how long or for which batch, and what keeps it safe.", ar: "اكتب ما الذي سيتم بطريقة مختلفة، ولماذا، ولأي مدة أو أي تشغيلة، وما الذي يحافظ على السلامة." },
      { en: "Wait for the approval. Nothing of it is done before it.", ar: "انتظر الموافقة. لا يُنفَّذ شيء منه قبلها." },
    ],
  },
  {
    id: "audit", href: "/navigator/audits", en: "Answer an audit finding", ar: "الرد على ملاحظة تدقيق", for: canRaise,
    steps: [
      { en: "On Home, press the finding that waits for you.", ar: "من الصفحة الرئيسية اضغط الملاحظة التي تنتظرك." },
      { en: "Write why it happened, and what else it may affect. You have thirty days from the report.", ar: "اكتب سبب حدوثها وما الذي قد تؤثر فيه أيضًا. أمامك ثلاثون يومًا من تاريخ التقرير." },
      { en: "Say what is done about it, by whom and by when, and what will show that it was done.", ar: "اكتب ما الذي سيتم، ومن سيقوم به، وموعده، وما الذي يثبت أنه تم." },
      { en: "Press «Send the answer». The auditor accepts it or sends it back with what is missing. Accepted, it is the plan of the CAPA.", ar: "اضغط «Send the answer». يقبله المدقق أو يعيده إليك مع ما ينقصه. وإذا قُبل يصبح هو خطة CAPA." },
    ],
  },
  {
    id: "change", href: "/navigator/change-control/new", en: "Propose a change", ar: "اقتراح تغيير", for: canRaise,
    steps: [
      { en: "Press «Report it», then «Propose a change».", ar: "اضغط «Report it|إبلاغ»، ثم «Propose a change|اقتراح تغيير»." },
      { en: "Say what is done today, what you propose and why.", ar: "اكتب ما يُعمل به اليوم، وما تقترحه، ولماذا." },
      { en: "Wait for the approval. Nothing is changed before it.", ar: "انتظر الموافقة. لا يتغير شيء قبلها." },
    ],
  },
];

/** The tasks of this person's role, and those of a team for whoever has one. */
export const howToFor = (user: User, team = false): HowTo[] =>
  HOW_TO.filter((h) => (staff(user) ? (!h.for || h.for(user)) && (team || !h.team) : h.id === "find"));
