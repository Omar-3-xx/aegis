import { RETENTION_LABELS } from "@/lib/documents";
import { usualRetention } from "@/lib/pack";
import { departments } from "@/lib/settings";
import { DOC_TYPES } from "@/lib/store/schema";
import { cairoDay } from "@/lib/time";
import { listUsers } from "@/lib/users";
import { db, requireCan } from "@/server/context";
import { NewDocumentForm } from "@/ui/new-document";
import { PageHead } from "@/ui/ui";
import { createDocumentAction } from "../actions";

export const metadata = { title: "New document" };

export default async function NewDocument({ searchParams }: { searchParams: Promise<{ dept?: string; type?: string; parent?: string }> }) {
  const user = await requireCan("manageDocuments");
  const store = db();
  const given = await searchParams; // the Navigator opens this form at the folder or document it was asked from
  const people = listUsers(store).filter((u) => u.status === "active");
  const parents = store
    .prepare("SELECT code, title, department, process_owner, retention_class FROM documents WHERE type IN ('SOP', 'Policy', 'Manual') AND cancelled = 0 ORDER BY code")
    .all() as { code: string; title: string; department: string; process_owner: string; retention_class: string }[];
  // The process owner a department's newest document names is the one its next document starts with.
  const owners = new Map(
    (store.prepare("SELECT department, process_owner FROM documents WHERE cancelled = 0 AND parent_id IS NULL ORDER BY id").all() as { department: string; process_owner: string }[]).map((d) => [d.department, d.process_owner]),
  );
  const depts = departments(store);
  return (
    <>
      <PageHead
        eyebrow="Document control · QAS001"
        title={
          <>
            A new <em>document</em>
          </>
        }
        lead="Give it a title. AEGIS gives it its code and fills in the rest."
      />
      <NewDocumentForm
        action={createDocumentAction}
        start={{
          type: DOC_TYPES.find((t) => t === given.type) ?? "SOP",
          department: depts.find((d) => d.code === given.dept)?.code ?? "",
          parent: parents.find((p) => p.code === given.parent)?.code ?? "",
        }}
        departments={depts.map((d) => ({ value: d.code, label: d.name, owner: owners.get(d.code) ?? "", retention: usualRetention(d.code) }))}
        parents={parents.map((p) => ({ value: p.code, label: `${p.code} · ${p.title}`, department: p.department, owner: p.process_owner, retention: p.retention_class }))}
        people={people.map((u) => ({ value: String(u.id), label: `${u.name} · ${u.job_title}` }))}
        jobTitles={[...new Set(people.map((u) => u.job_title))].sort()}
        retentions={Object.entries(RETENTION_LABELS).map(([value, label]) => ({ value, label }))}
        me={String(user.id)}
        today={cairoDay()}
      />
    </>
  );
}
