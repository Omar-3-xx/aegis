import Link from "next/link";
import { can } from "@/lib/users";
import { requireUser } from "@/server/context";
import { No, Section } from "@/ui/bar";
import { Table } from "@/ui/ui";

export const metadata = { title: "Tools" };

export default async function Tools() {
  const user = await requireUser();
  const rows = [
    ...(can(user, "manageDocuments")
      ? [
          { href: "/navigator/folder", name: "New Folder", about: "Add a folder to the Navigator, for everyone or for some roles and job titles." },
          { href: "/navigator/tools/presets", name: "Quick Links for All", about: "Choose the folders that are quick links for everyone." },
          { href: "/navigator/tools/batch", name: "Batch Upload", about: "Attach several draft PDFs at once. Each goes to the document whose code is in its name." },
        ]
      : []),
    ...(can(user, "broadcast") ? [{ href: "/navigator/tools/broadcasts", name: "Broadcasts", about: "Show a short message to everyone above the Navigator." }] : []),
    { href: "/navigator/to-do/reminder", name: "New Reminder", about: "A reminder for yourself, on the day you choose." },
    { href: "/backup", name: "Backup", about: "Keep a copy of your own record, or of the whole system if that is your role." },
  ];
  return (
    <Section title="Tools">
      <Table
        rows={rows.map((r, i) => ({ ...r, no: i + 1 }))}
        keyOf={(r) => r.href}
        empty=""
        columns={[
          { label: "No.", width: "4rem", cell: (r) => <No n={r.no} /> },
          { label: "Tool", width: "32%", cell: (r) => <Link href={r.href}><b>{r.name}</b></Link> },
          { label: "What it does", cell: (r) => r.about },
        ]}
      />
    </Section>
  );
}
