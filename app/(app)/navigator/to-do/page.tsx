import Link from "next/link";
import { cairoDay, showDate, showTime } from "@/lib/time";
import { TODO_GROUPS, TODO_LABELS, todoFor, type TodoGroup, type TodoItem } from "@/lib/todo";
import { db, requireUser } from "@/server/context";
import { ActionForm } from "@/ui/client";
import { RefreshButton } from "@/ui/refresh";
import { Icon } from "@/ui/icons";
import { Section } from "@/ui/bar";
import { Table, Tag } from "@/ui/ui";
import { removeItemsAction } from "./actions";

export const metadata = { title: "To Do" };

const SORTS = {
  due: { label: "Due", by: (i: TodoItem) => i.due ?? "9999" },
  since: { label: "Since", by: (i: TodoItem) => i.since },
  title: { label: "Item", by: (i: TodoItem) => i.title.toLowerCase() },
  module: { label: "From", by: (i: TodoItem) => i.module },
} as const;
type Sort = keyof typeof SORTS;

/** NV-05: everything that waits for this person, from every part of AEGIS, in one list. */
export default async function ToDo({ searchParams }: { searchParams: Promise<{ group?: string; sort?: string; down?: string }> }) {
  const user = await requireUser();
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
      <Link className="sorter" href={`/navigator/to-do?${q}`} aria-label={`Sort by ${SORTS[s].label}`}>
        {SORTS[s].label}
        {s === sort ? (down ? " ↓" : " ↑") : ""}
      </Link>
    );
  };
  const clearable = rows.some((r) => r.clearable);
  const list = (
    <Table
      rows={rows}
      keyOf={(r) => r.key}
      empty={group ? `Nothing under ${TODO_LABELS[group]}.` : "Nothing waits for you."}
      columns={[
        ...(clearable ? [{ label: "", width: "2.6rem", cell: (r: TodoItem) => (r.clearable ? <input type="checkbox" name="item" value={r.key} aria-label={`Choose ${r.title}`} /> : null) }] : []),
        {
          label: "Item", head: head("title"),
          cell: (r) => (
            <>
              {r.href ? <Link href={r.href}><b>{r.title}</b></Link> : <b>{r.title}</b>}
              {r.detail ? <div className="small muted" style={{ whiteSpace: "pre-line" }}>{r.detail}</div> : null}
            </>
          ),
        },
        ...(group ? [] : [{ label: "List", width: "8rem", cell: (r: TodoItem) => TODO_LABELS[r.group] }]),
        { label: "From", head: head("module"), width: "7rem", cell: (r) => r.module },
        { label: "Due", head: head("due"), width: "9rem", cell: (r) => (r.due ? r.due < today ? <Tag kind="overdue">{showDate(r.due)}</Tag> : showDate(r.due) : r.urgent ? <Tag kind="open">Now</Tag> : "") },
        { label: "Since", head: head("since"), width: "9rem", cell: (r) => <span title={showTime(r.since)}>{showDate(cairoDay(r.since))}</span> },
      ]}
    />
  );
  return (
    <Section
      title={group ? TODO_LABELS[group] : "To Do"}
      count={rows.length}
      tools={
        <>
          <Link href="/navigator/to-do/reminder" title="New reminder" aria-label="New reminder">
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
              Remove the ticked items
            </button>
            <span className="small muted">Notifications and reminders only. Work leaves the list when it is done.</span>
          </div>
        </ActionForm>
      ) : (
        list
      )}
    </Section>
  );
}
