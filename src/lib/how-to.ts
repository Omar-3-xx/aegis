import { canRaise } from "./issue-workflow.ts";
import { can, has, type User } from "./users.ts";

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
      { en: "Press «Write it in AEGIS» beside each form. If a form is already written in Word, save it as a PDF and press «Attach».", ar: "اضغط «Write it in AEGIS» بجانب كل نموذج. ولو النموذج مكتوب على Word، احفظه PDF واضغط «Attach»." },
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
    id: "change-sop", href: "/documents", en: "Change an SOP already in use", ar: "تعديل تعليمة سارية", for: controller,
    steps: [
      { en: "Open the SOP, then open «Open a new issue (a revision)».", ar: "افتح التعليمة، ثم افتح «Open a new issue (a revision)»." },
      { en: "Choose who writes it, say what changes and why, and press «Open the new issue».", ar: "اختر من يكتبها، واذكر ما الذي يتغير ولماذا، ثم اضغط «Open the new issue»." },
      { en: "From here it is the same as a new SOP. Staff keep using the issue in use until the new one starts.", ar: "بعد ذلك نفس خطوات التعليمة الجديدة. يظل العمل بالإصدار الساري حتى يبدأ الجديد." },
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
      { en: "Read the SOP and its forms.", ar: "اقرأ التعليمة ونماذجها." },
      { en: "Choose «No comments», or «I have comments» and write them. Press «Record my review».", ar: "اختر «No comments|لا توجد ملاحظات»، أو «I have comments|عندي ملاحظات» واكتب ملاحظاتك، ثم اضغط «Record my review|تسجيل ردي»." },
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
    id: "my-copy", href: "/documents/copies", en: "Sign for a printed copy you keep", ar: "استلام نسخة مطبوعة تحتفظ بها", for: staff,
    steps: [
      { en: "When the paper is in your hands, press «Sign for it» on your Home and enter your own password.", ar: "عندما يصبح الورق في يدك اضغط «Sign for it|توقيع الاستلام» في صفحتك الرئيسية وأدخل كلمة المرور الخاصة بك." },
      { en: "Before you work from any printed copy, scan its code with your phone. Green means it is the issue in use.", ar: "قبل العمل بأي نسخة مطبوعة امسح الكود بهاتفك. الأخضر يعني أنها الإصدار الساري." },
      { en: "When a new issue starts, hand the old copy back to Document Control. Never photocopy it.", ar: "عند بدء إصدار جديد سلّم النسخة القديمة إلى ضبط الوثائق. لا تصوّرها أبدًا." },
    ],
  },
  {
    id: "problem", href: "/navigator/issues/new", en: "Report a problem", ar: "الإبلاغ عن مشكلة", for: canRaise,
    steps: [
      { en: "Press «Report it», then «Report a problem», and choose the kind.", ar: "اضغط «Report it|إبلاغ»، ثم «Report a problem|مشكلة في العمل»، واختر النوع." },
      { en: "Say what happened, where and when. Facts only, and never a patient's name.", ar: "اكتب ما حدث وأين ومتى. وقائع فقط، ولا تكتب اسم أي مريض." },
      { en: "Press «Raise the issue». It goes to the person who handles it.", ar: "اضغط «Raise the issue». تصل المشكلة إلى المسؤول عنها." },
      { en: "An adverse event is not reported here: tell Pharmacovigilance the same working day.", ar: "الأعراض الجانبية لا يُبلَّغ عنها هنا: أبلغ إدارة اليقظة الدوائية في نفس يوم العمل." },
    ],
  },
  {
    id: "complaint", href: "/navigator/complaints/new", en: "Report a complaint", ar: "الإبلاغ عن شكوى", for: canRaise,
    steps: [
      { en: "Press «Report it», then «Report a complaint».", ar: "اضغط «Report it|إبلاغ»، ثم «Report a complaint|شكوى»." },
      { en: "Give the product, the batch number if you know it, and the problem in their words.", ar: "اكتب اسم المنتج ورقم التشغيلة إن عرفته، والمشكلة كما قالوها." },
      { en: "Say whether anybody was harmed. If so, tell Pharmacovigilance today as well.", ar: "حدّد هل تضرر أحد. إن حدث ضرر فأبلغ إدارة اليقظة الدوائية اليوم أيضًا." },
      { en: "Press «Pass it to Quality». Home shows you who has it now, under «What you reported».", ar: "اضغط «Pass it to Quality». صفحتك الرئيسية تبيّن عند من هي الآن، تحت «What you reported|ما أبلغت عنه»." },
    ],
  },
  {
    id: "nonconformance", href: "/navigator/nonconformance/new", en: "Report a damaged or wrong product", ar: "الإبلاغ عن منتج تالف أو غير مطابق", for: canRaise,
    steps: [
      { en: "Set it apart first: label it Not for sale and move it to its area.", ar: "اعزل المنتج أولًا: ضع عليه ملصق 'غير صالح للبيع' وانقله إلى منطقته." },
      { en: "Press «Report it», then «Report a non-conformance». Say what failed, and give the batch with its quantity; «Add another batch» adds the next one.", ar: "اضغط «Report it|إبلاغ»، ثم «Report a non-conformance|منتج أو شحنة غير مطابقة». اكتب ما الذي لم يطابق، وسجّل التشغيلة وكميتها؛ وزر «Add another batch» يضيف التشغيلة التالية." },
      { en: "Press «Report it», the same working day. Quality decides what happens to the stock.", ar: "اضغط «Report it» في يوم العمل نفسه. تقرر الجودة مصير المخزون." },
    ],
  },
  {
    id: "deviation", href: "/navigator/deviations/new", en: "Report a deviation", ar: "الإبلاغ عن انحراف", for: canRaise,
    steps: [
      { en: "First do what keeps it safe: stop the work, and hold and label any batch it touches.", ar: "أولًا افعل ما يحمي المنتج: أوقف العمل، واحجز أي تشغيلة متأثرة وضع عليها ملصقًا." },
      { en: "Press «Report it», then «Report a deviation». Say what happened, what it departs from, and what you did at once.", ar: "اضغط «Report it|إبلاغ»، ثم «Report a deviation|انحراف عن الإجراء». اكتب ما حدث، وعن أي إجراء انحرف، وما فعلته فورًا." },
      { en: "Press «Report it» the same working day. Quality classifies it within one working day.", ar: "اضغط «Report it» في يوم العمل نفسه. تصنّفه الجودة خلال يوم عمل واحد." },
      { en: "A change you plan on purpose is asked for first, with «Ask for a planned deviation», and done only once it is approved.", ar: "أي انحراف مخطط له يُطلب أولًا من «Ask for a planned deviation»، ولا يُنفَّذ إلا بعد الموافقة عليه." },
    ],
  },
  {
    id: "audit", href: "/navigator/audits", en: "Answer an audit finding", ar: "الرد على ملاحظة تدقيق", for: canRaise,
    steps: [
      { en: "On Home, press the finding that waits for you.", ar: "من الصفحة الرئيسية اضغط الملاحظة التي تنتظرك." },
      { en: "Write why it happened, and what else it may affect. You have thirty days from the report.", ar: "اكتب سبب حدوثها وما الذي قد تؤثر فيه أيضًا. أمامك ثلاثون يومًا من تاريخ التقرير." },
      { en: "Press «Send the answer». Quality opens its CAPA and checks the evidence.", ar: "اضغط «Send the answer». تفتح الجودة إجراء CAPA لها وتتحقق من الدليل." },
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

/** The tasks of this person's role. Reporting a problem is shown once Quality has set it up (`reporting`), and those of a team to whoever has one. */
export const howToFor = (user: User, reporting = true, team = false): HowTo[] =>
  HOW_TO.filter((h) => (staff(user) ? (!h.for || h.for(user)) && (reporting || h.id !== "problem") && (team || !h.team) : h.id === "find"));
