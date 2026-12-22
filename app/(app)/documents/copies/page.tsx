import Link from "next/link";
import { redirect } from "next/navigation";
import { allCopies, collectBy, copiesHeldBy, COPY_VIEWS, inView, seesCopies, type CopyView } from "@/lib/copies";
import { scansCopies } from "@/lib/copy-scan";
import { codeWithVersion, getDocument, register } from "@/lib/documents";
import { departments } from "@/lib/settings";
import { cairoDay } from "@/lib/time";
import { can } from "@/lib/users";
import { db, requireUser } from "@/server/context";
import { speakTo } from "@/server/lang";
import { CopyTable } from "@/ui/copy-parts";
import { InLang, PageHead, Section } from "@/ui/ui";

export const metadata = { title: "Printed copies" };

const EMPTY: Record<CopyView, string> = {
  out: "No numbered copy is out.", collect: "No copy of an old issue is out.", destroy: "Nothing waits to be destroyed.", ended: "No copy has ended yet.",
};

/** PC-09: the register of the numbered printed copies. Staff see the ones they keep. */
export default async function Copies({ searchParams }: { searchParams: Promise<{ view?: string; dept?: string; for?: string }> }) {
  const user = await requireUser();
  const store = db();
  const p = await searchParams;
  const all = seesCopies(user);
  const controller = can(user, "manageCopies");
  if (p.for && all && getDocument(store, p.for)) redirect(`/documents/${encodeURIComponent(p.for)}/copies`);
  const { lang, say } = await speakTo(user);
  const head = (
    <PageHead
      eyebrow={say("Documents", "الوثائق")}
      title={
        <>
          {say("Numbered", "النسخ")} <em>{say("printed copies", "المطبوعة")}</em>
        </>
      }
      lead={all ? "Every copy that Document Control printed with the blue stamp: where it is, who keeps it, and whether it is still the issue in use." : say("The printed copies you keep. Hand one back to Document Control as soon as a new issue starts.", "النسخ المطبوعة التي عندك. أعد النسخة إلى ضبط الوثائق فور بدء إصدار جديد.")}
    />
  );

  if (!all) {
    return (
      <InLang lang={lang}>
        {head}
        <CopyTable store={store} rows={copiesHeldBy(store, user.id)} empty={say("You keep no printed copy.", "لا توجد نسخ مطبوعة عندك.")} named lang={lang} />
      </InLang>
    );
  }

  const rows = allCopies(store).filter((c) => !p.dept || c.department === p.dept);
  const view: CopyView = Object.hasOwn(COPY_VIEWS, p.view ?? "") ? (p.view as CopyView) : "out";
  const today = cairoDay();
  const late = rows.filter((c) => (collectBy(store, c) ?? today) < today).length;
  const link = (v: CopyView) => `/documents/copies?${new URLSearchParams({ view: v, ...(p.dept ? { dept: p.dept } : {}) })}`;
  return (
    <>
      {head}
      {late ? (
        <p className="note">
          <b>{late === 1 ? "One copy of an old issue is" : `${late} copies of old issues are`} late.</b> <Link href={link("collect")}>See who keeps {late === 1 ? "it" : "them"}</Link>
        </p>
      ) : null}
      {scansCopies(user) ? (
        <p className="acts">
          <Link className="btn ghost" href="/documents/copies/scan">
            Scan papers that came back
          </Link>
        </p>
      ) : null}
      {controller ? (
        <Section title="Print a copy">
          <form className="f" method="get">
            <div className="row">
              <label className="fld">
                <span>The document</span>
                <select name="for" required defaultValue="">
                  <option value="">Choose</option>
                  {register(store).filter((r) => r.issue_no && !r.cancelled).map((r) => (
                    <option key={r.code} value={r.code}>
                      {codeWithVersion(r, r.issue_no!)} {r.title}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <button className="btn" type="submit">
              Next
            </button>
          </form>
        </Section>
      ) : null}
      <Section title="The register" count={rows.length}>
        <nav className="views" aria-label="Copies by where they stand">
          {(Object.keys(COPY_VIEWS) as CopyView[]).map((v) => (
            <Link key={v} href={link(v)} aria-current={v === view ? "page" : undefined}>
              {COPY_VIEWS[v]} <span>{rows.filter((c) => inView(c, v)).length}</span>
            </Link>
          ))}
        </nav>
        <CopyTable store={store} rows={rows.filter((c) => inView(c, view))} empty={EMPTY[view]} named />
        <form className="f" method="get" style={{ marginTop: 18 }}>
          <input type="hidden" name="view" value={view} />
          <div className="row">
            <label className="fld">
              <span>Department</span>
              <select name="dept" defaultValue={p.dept ?? ""}>
                <option value="">All departments</option>
                {departments(store).map((d) => (
                  <option key={d.code} value={d.code}>
                    {d.name}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="acts">
            <button className="btn ghost" type="submit">
              Show
            </button>
            <Link className="btn ghost" href="/navigator/reports/printed-copies">
              As a report
            </Link>
            <Link className="btn ghost" href="/navigator/reports/copies-destroyed">
              Destruction record
            </Link>
          </div>
        </form>
      </Section>
    </>
  );
}
