import { visibleDocuments } from "@/lib/navigator";
import { mayAsk, staffDepartments } from "@/lib/sop-requests";
import { db, requireUser } from "@/server/context";
import { speakTo } from "@/server/lang";
import { AskForm, type AskKind } from "@/ui/ask-form";
import { InLang, PageHead } from "@/ui/ui";
import { askAction } from "../requests/actions";

export const metadata = { title: "Ask for an SOP" };

/** DC-44: QAS001-F01, asked in three questions: a new SOP, a change to a document in use, or the end of one. */
export default async function AskForAnSop({ searchParams }: { searchParams: Promise<{ code?: string; end?: string }> }) {
  const user = await requireUser();
  const store = db();
  const { lang, say } = await speakTo(user);
  const { code = "", end } = await searchParams;
  const seen = visibleDocuments(store, user);
  const inUse = seen.filter((d) => d.status === "effective").map((d) => ({ code: d.code, title: d.title }));
  const about = inUse.find((d) => d.code === code.trim().toUpperCase())?.code ?? "";
  const wanted: AskKind = code ? (end ? "cancel" : "change") : "new";
  const kind: AskKind = mayAsk(store, user, wanted) ? wanted : "change";
  if (!mayAsk(store, user, "change")) {
    return (
      <InLang lang={lang} className="col">
        <PageHead eyebrow="Ask for an SOP" title="A request for an SOP" lead="The Inspector role reads only." />
      </InLang>
    );
  }
  // The head follows the form: a request for a new SOP may turn into a change of one, and back, without losing a word.
  const head = (title: string, rest: string, lead: string) => (
    <PageHead
      eyebrow={say("Documents", "الوثائق")}
      title={
        <>
          {title} <em>{rest}</em>
        </>
      }
      lead={lead}
    />
  );
  return (
    <InLang lang={lang} className="col">
      <AskForm
        key={`${kind} ${about}`} lang={lang} start={kind} about={about} inUse={inUse} departments={staffDepartments(store)} send={askAction}
        mayNew={mayAsk(store, user, "new")}
        heads={{
          new: head(say("Ask for an SOP.", "طلب SOP."), say("Three questions.", "ثلاثة أسئلة."), say("You are not writing it yet. Quality says first whether Sato needs it.", "أنت لا تكتبه الآن. الجودة تقرر أولًا هل نحتاجه.")),
          change: head(say("Ask for a change", "طلب تعديل"), say("to a document.", "في وثيقة."), say("The document stays in use as it is until its new issue is signed.", "تبقى الوثيقة سارية كما هي حتى يُوقَّع إصدارها الجديد.")),
          cancel: head(say("Ask for the end", "طلب إلغاء"), say("of a document.", "وثيقة."), say("The document stays in use until Quality has decided.", "تبقى الوثيقة سارية حتى تقرر الجودة.")),
        }}
        titles={seen.filter((d) => d.type !== "Form" && d.type !== "Appendix").map((d) => ({ code: d.code, title: d.title }))}
      />
    </InLang>
  );
}
