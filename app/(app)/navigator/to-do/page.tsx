import Link from "next/link";
import { arabicOf, dateIn, timeIn } from "@/lib/arabic";
import { cairoDay } from "@/lib/time";
import { MODULE_AR, TODO_GROUPS, TODO_LABELS, TODO_LABELS_AR, todoFor, type TodoGroup, type TodoItem } from "@/lib/todo";
import { db, requireUser } from "@/server/context";
import { speakTo } from "@/server/lang";
import { ActionForm } from "@/ui/client";
import { RefreshButton } from "@/ui/refresh";
import { Icon } from "@/ui/icons";
import { Section } from "@/ui/bar";
import { InLang, Table, Tag } from "@/ui/ui";
import { removeItemsAction } from "./actions";

export const metadata = { title: "To Do" };

const SORTS = {
  due: { label: "Due", ar: "الموعد", by: (i: TodoItem) => i.due ?? "9999" },
  since: { label: "Since", ar: "منذ", by: (i: TodoItem) => i.since },
  title: { label: "Item", ar: "العمل", by: (i: TodoItem) => i.title.toLowerCase() },
  module: { label: "From", ar: "من", by: (i: TodoItem) => i.module },
} as const;
type Sort = keyof typeof SORTS;

/** NV-05: everything that waits for this person, from every part of AEGIS, in one list. */
export default async function ToDo({ searchParams }: { searchParams: Promise<{ group?: string; sort?: string; down?: string }> }) {
  const user = await requireUser();
  const { lang, say } = await speakTo(user);
  const p = await searchParams;
  const group = (TODO_GROUPS as readonly string[]).includes(p.group ?? "") ? (p.group as TodoGroup) : null;
  const sort: Sort = p.sort && Object.hasOwn(SORTS, p.sort) ? (p.sort as Sort) : "due";
  const down = p.down === "1";
  const by = SORTS[sort].by;
  const rows = todoFor(db(), user)
    .filter((i) => !group || i.group === group)
    .sort((a, b) => by(a).localeCompare(by(b)) * (down ? -1 : 1) || a.since.localeCompare(b.since));
  const today = cairoDay();
  const head = (s: Sort) => {
    const q = new URLSearchParams({ ...(group ? { group } : {}), sort: s, ...(s === sort && !down ? { down: "1" } : {}) });
    return (
      <Link className="sorter" href={`/navigator/to-do?${q}`} aria-label={say(`Sort by ${SORTS[s].label}`, `ترتيب حسب ${SORTS[s].ar}`)}>
        {say(SORTS[s].label, SORTS[s].ar)}
        {s === sort ? (down ? " ↓" : " ↑") : ""}
      </Link>
    );
  };
  // What AEGIS says of a line, in the person's language; a sentence with no Arabic is shown as it is.
  const told = (said: string) => (lang === "ar" ? (arabicOf(said) ?? <bdi>{said}</bdi>) : said);
  const clearable = rows.some((r) => r.clearable);
  const list = (
    <Table
      rows={rows}
      keyOf={(r) => r.key}
      empty={group ? say(`Nothing under ${TODO_LABELS[group]}.`, "لا يوجد شيء هنا.") : say("Nothing waits for you.", "لا شيء مطلوب منك الآن.")}
      columns={[
        ...(clearable ? [{ label: "", width: "2.6rem", cell: (r: TodoItem) => (r.clearable ? <input type="checkbox" name="item" value={r.key} aria-label={say(`Choose ${r.title}`, `اختيار ${r.title}`)} /> : null) }] : []),
        {
          label: say("Item", "العمل"), head: head("title"),
          cell: (r) => (
            <>
              {r.href ? <Link href={r.href}><b><bdi>{r.title}</bdi></b></Link> : <b><bdi>{r.title}</bdi></b>}
              {[r.detail, r.note].map((said, n) => (said ? <div key={n} className="small muted" style={{ whiteSpace: "pre-line" }}>{told(said)}</div> : null))}
            </>
          ),
        },
        ...(group ? [] : [{ label: say("List", "القائمة"), width: "8rem", cell: (r: TodoItem) => say(TODO_LABELS[r.group], TODO_LABELS_AR[r.group]) }]),
        { label: say("From", "من"), head: head("module"), width: "7rem", cell: (r) => say(r.module, MODULE_AR[r.module]) },
        { label: say("Due", "الموعد"), head: head("due"), width: "9rem", cell: (r) => (r.due ? r.due < today ? <Tag kind="overdue">{dateIn(lang, r.due)}</Tag> : dateIn(lang, r.due) : r.urgent ? <Tag kind="open">{say("Now", "الآن")}</Tag> : "") },
        { label: say("Since", "منذ"), head: head("since"), width: "9rem", cell: (r) => <span title={timeIn(lang, r.since)}>{dateIn(lang, cairoDay(r.since))}</span> },
      ]}
    />
  );
  return (
    <InLang lang={lang}>
    <Section
      title={group ? say(TODO_LABELS[group], TODO_LABELS_AR[group]) : say("To Do", "القائمة كاملة")}
      count={rows.length}
      tools={
        <>
          <Link href="/navigator/to-do/reminder" title={say("New reminder", "تذكير جديد")} aria-label={say("New reminder", "تذكير جديد")}>
            <Icon name="plus" size={18} />
          </Link>
          <RefreshButton />
        </>
      }
    >
      {clearable ? (
        <ActionForm className="f wide" action={removeItemsAction}>
          {list}
          <div className="acts">
            <button className="btn ghost small" type="submit">
              {say("Remove the ticked items", "إزالة ما اخترته")}
            </button>
            <span className="small muted">{say("Notifications and reminders only. Work leaves the list when it is done.", "للجديد والتذكيرات فقط. العمل يخرج من القائمة عندما يتم.")}</span>
          </div>
        </ActionForm>
      ) : (
        list
      )}
    </Section>
    </InLang>
  );
}
