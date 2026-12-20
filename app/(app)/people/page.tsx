import Link from "next/link";
import { departments } from "@/lib/settings";
import { showTime } from "@/lib/time";
import { can, listUsers, ROLE_LABELS, systemAdminCount } from "@/lib/users";
import { db, requireAny } from "@/server/context";
import { ActionForm, PrintButton } from "@/ui/client";
import { PageHead, PrintHead, Section, Table, Tag } from "@/ui/ui";
import { createPersonAction, recordAccessReportPrint } from "./actions";

export const metadata = { title: "People" };

export default async function People({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const user = await requireAny("manageUsers", "readAudit");
  const store = db();
  const { q = "" } = await searchParams;
  const admin = can(user, "manageUsers");
  const all = listUsers(store);
  const needle = q.trim().toLowerCase();
  const rows = needle ? all.filter((u) => `${u.name} ${u.job_title} ${u.department ?? ""}`.toLowerCase().includes(needle)) : all;
  const admins = systemAdminCount(store);

  return (
    <>
      <PrintHead title="User access report" by={user.name} />
      <PageHead
        eyebrow="Access · AC-11"
        title={
          <>
            People and <em>their roles</em>
          </>
        }
        lead="One personal account for each person, created by the staff link from Phoenix or by a System Administrator. This list is also the user access report; the access review itself, confirmed by each line manager, is under Access reviews."
      >
        <p className="acts noprint" style={{ marginTop: 14 }}>
          <Link className="btn" href="/people/access-review">
            Access reviews
          </Link>
          <PrintButton record={recordAccessReportPrint} label="Print the access report" />
          {can(user, "exportCopies") ? (
            <a className="btn ghost" href={"/word/list/access-report"}>
              Word copy
            </a>
          ) : null}
        </p>
      </PageHead>

      {admins < 2 ? <p className="note"><b>Only {admins} System Administrator.</b> AEGIS needs two, so that no one person holds the system alone.</p> : null}

      <form className="f wide noprint" method="get">
        <div className="row">
          <label className="fld">
            <span>Find a person</span>
            <input type="search" name="q" defaultValue={q} />
          </label>
        </div>
      </form>

      <Section title="Accounts" count={`${rows.length} of ${all.length}`}>
        <Table
          rows={rows}
          keyOf={(u) => u.id}
          empty="No one matches."
          dim={(u) => u.status !== "active"}
          columns={[
            { label: "Name", width: "20%", cell: (u) => (admin ? <Link href={`/people/${u.id}`}>{u.name}</Link> : u.name) },
            { label: "Job title", cell: (u) => (<>{u.job_title}{u.department ? <div className="small muted">{u.department}</div> : null}</>) },
            { label: "Roles", width: "24%", cell: (u) => u.roles.map((r) => ROLE_LABELS[r]).join(", ") },
            {
              // Status and last sign-in share one column, so the job title keeps room for whole words.
              label: "Status · last sign-in",
              width: "12rem",
              cell: (u) => (
                <>
                  {u.locked ? <Tag kind="locked">Locked</Tag> : <Tag kind={u.status}>{u.status === "active" ? "Active" : "Disabled"}</Tag>}
                  <div className="small muted">{u.last_sign_in_at ? `Signed in ${showTime(u.last_sign_in_at)}` : "Never signed in"}</div>
                </>
              ),
            },
          ]}
        />
      </Section>

      {admin ? (
        <Section title="Add a person by hand">
          <p className="small muted">Normally the staff link from Phoenix creates every account. Add someone by hand only with a reason, for example a consultant who is not in Phoenix.</p>
          <details className="panel">
            <summary>Add a person</summary>
            <ActionForm action={createPersonAction}>
              <div className="row">
                <label className="fld">
                  <span>HR id</span>
                  <input name="hrId" required />
                </label>
                <label className="fld">
                  <span>Full name</span>
                  <input name="name" required />
                </label>
              </div>
              <div className="row">
                <label className="fld">
                  <span>Job title</span>
                  <input name="jobTitle" required />
                </label>
                <label className="fld">
                  <span>Department</span>
                  <select name="department" defaultValue="">
                    <option value="">Not set</option>
                    {departments(store).map((d) => (
                      <option key={d.code} value={d.name}>
                        {d.name}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <div className="row">
                <label className="fld">
                  <span>Work e-mail</span>
                  <input name="email" type="email" />
                </label>
                <label className="fld">
                  <span>Line manager</span>
                  <select name="manager" defaultValue="">
                    <option value="">Not set</option>
                    {all.filter((u) => u.status === "active").map((u) => (
                      <option key={u.id} value={u.hr_id}>
                        {u.name}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <label className="fld">
                <span>Reason</span>
                <input name="reason" required />
              </label>
              <button className="btn" type="submit">
                Create the account
              </button>
            </ActionForm>
          </details>
        </Section>
      ) : null}
    </>
  );
}
