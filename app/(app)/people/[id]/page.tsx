import Link from "next/link";
import { notFound } from "next/navigation";
import { searchAudit } from "@/lib/audit";
import { ROLES } from "@/lib/store/schema";
import { showDate, showTime, datesIn } from "@/lib/time";
import { getUser, inStaffList, listUsers, PRIVILEGED, ROLE_LABELS } from "@/lib/users";
import { db, requireCan } from "@/server/context";
import { ActionForm } from "@/ui/client";
import { Facts, PageHead, Section, Table, Tag } from "@/ui/ui";
import { disableAction, enableAction, grantAction, jobTitleAction, lineManagerAction, resetSecondFactorAction, revokeAction, setupCodeAction, unlockAction } from "../actions";

export const metadata = { title: "Person" };

function Reasoned({ action, label, warn, confirm }: { action: Parameters<typeof ActionForm>[0]["action"]; label: string; warn?: boolean; confirm?: string }) {
  return (
    <ActionForm action={action} className="acts" confirm={confirm}>
      <input name="reason" placeholder="Reason" aria-label="Reason" required style={{ flex: "1 1 12rem", width: "auto" }} />
      <button className={warn ? "btn warn small" : "btn small"} type="submit">
        {label}
      </button>
    </ActionForm>
  );
}

export default async function Person({ params }: { params: Promise<{ id: string }> }) {
  const admin = await requireCan("manageUsers");
  const store = db();
  const person = getUser(store, Number((await params).id));
  if (!person) notFound();
  const manager = person.manager_hr_id ? listUsers(store).find((u) => u.hr_id.toLowerCase() === person.manager_hr_id!.toLowerCase()) : null;
  const history = searchAudit(store, { ref: person.name, limit: 30 }).filter((a) => a.entity === "user" || a.entity === "security");
  const missing = ROLES.filter((r) => !person.roles.includes(r));

  return (
    <>
      <PageHead eyebrow="Account" title={person.name} lead={person.job_title}>
        <p className="small" style={{ marginTop: 10 }}>
          <Link href="/people">Back to people</Link> · <Link href={`/training/record/${encodeURIComponent(person.hr_id)}`}>Training record</Link>
        </p>
      </PageHead>
      <Facts
        items={[
          ["Status", person.locked ? <Tag key="l" kind="locked">Locked</Tag> : <Tag key="s" kind={person.status}>{person.status === "active" ? "Active" : "Disabled"}</Tag>],
          ["Department", person.department],
          ["Line manager", manager?.name ?? (person.manager_hr_id ? "Not in AEGIS" : "")],
          ["Work e-mail", person.email],
          ["Joined", showDate(person.joined_on)],
          ["Left", showDate(person.left_on)],
          ["Password", person.has_password ? "Set by the person" : "Not set yet: give a set-up code"],
          ["Authenticator", person.has_second_factor ? "Set up" : person.roles.some((r) => PRIVILEGED.includes(r)) ? "Set up when the password is next set" : "Not needed for this role"],
          ["Last sign-in", person.last_sign_in_at ? showTime(person.last_sign_in_at) : "Never"],
        ]}
      />

      <Section title="Job title">
        <ActionForm action={jobTitleAction.bind(null, person.id)} className="f">
          <div className="row">
            <label className="fld">
              <span>Job title</span>
              <input name="jobTitle" defaultValue={person.job_title} required />
            </label>
            <label className="fld">
              <span>Reason</span>
              <input name="reason" required />
            </label>
          </div>
          <p className="small muted">For a person added by hand. A person in the Phoenix staff list keeps the job title Phoenix holds.</p>
          <button className="btn" type="submit">
            Change the job title
          </button>
        </ActionForm>
      </Section>

      {inStaffList(store, person.hr_id) ? null : (
        <Section title="Line manager">
          <ActionForm action={lineManagerAction.bind(null, person.id)} className="f">
            <div className="row">
              <label className="fld">
                <span>Line manager</span>
                <select name="manager" defaultValue={manager?.hr_id ?? ""}>
                  <option value="">No line manager in AEGIS</option>
                  {listUsers(store)
                    .filter((u) => u.status === "active" && u.id !== person.id)
                    .sort((a, b) => a.name.localeCompare(b.name))
                    .map((u) => (
                      <option key={u.id} value={u.hr_id}>
                        {u.name}, {u.job_title}
                      </option>
                    ))}
                </select>
              </label>
              <label className="fld">
                <span>Reason</span>
                <input name="reason" required />
              </label>
            </div>
            <p className="small muted">For a person added by hand. The line manager confirms their access in each access review; with none, Quality does.</p>
            <button className="btn" type="submit">
              Change the line manager
            </button>
          </ActionForm>
        </Section>
      )}

      <Section title="Roles">
        <Table
          rows={person.roles}
          keyOf={(r) => r}
          empty="No roles."
          columns={[
            { label: "Role", width: "30%", cell: (r) => ROLE_LABELS[r] },
            { label: "Remove", cell: (r) => (r === "employee" ? <span className="small muted">Every account holds it</span> : <Reasoned action={revokeAction.bind(null, person.id, r)} label="Remove" warn />) },
          ]}
        />
        {person.status === "active" && missing.length ? (
          <ActionForm action={grantAction.bind(null, person.id)} className="f" >
            <div className="row" style={{ marginTop: 14 }}>
              <label className="fld">
                <span>Give a role</span>
                <select name="role">
                  {missing.map((r) => (
                    <option key={r} value={r}>
                      {ROLE_LABELS[r]}
                    </option>
                  ))}
                </select>
              </label>
              <label className="fld">
                <span>Reason</span>
                <input name="reason" required />
              </label>
            </div>
            <p className="small muted">A System Administrator never approves, and the author of an issue never reviews or approves it: AEGIS refuses both. The first of Document Controller, Quality Approver or System Administrator ends the person&apos;s password: give them a set-up code, and they set a new one with an authenticator.</p>
            <button className="btn" type="submit">
              Give the role
            </button>
          </ActionForm>
        ) : null}
      </Section>

      <Section title="Sign-in">
        {person.status === "active" ? (
          <>
            <h3 className="sub">Set-up code</h3>
            <p className="small muted">For a first password or a forgotten one. AEGIS never shows or sends a password.</p>
            <ActionForm action={setupCodeAction.bind(null, person.id)} className="f" confirm={`Issue a new set-up code for ${person.name}?`}>
              <button className="btn ghost" type="submit">
                Issue a set-up code
              </button>
            </ActionForm>
          </>
        ) : null}
        {person.status === "active" && person.has_second_factor && person.id !== admin.id ? (
          <details className="fold">
            <summary>The authenticator is lost</summary>
            <p className="small">The old authenticator and the password of {person.name} end now. Another System Administrator then gives them a set-up code in person, and they set both again.</p>
            <Reasoned action={resetSecondFactorAction.bind(null, person.id)} label="End the authenticator" warn confirm={`End the authenticator and the password of ${person.name}?`} />
          </details>
        ) : null}
        {person.locked ? (
          <>
            <h3 className="sub">Unlock after five failed sign-ins</h3>
            <Reasoned action={unlockAction.bind(null, person.id)} label="Unlock" />
          </>
        ) : null}
        {person.status === "active" ? (
          person.id === admin.id ? (
            <>
              <h3 className="sub">Disable the account</h3>
              <p className="small muted">You cannot disable your own account.</p>
            </>
          ) : (
            // GEN-06: disabling is rare and stops a person working, so it is folded and asked once more.
            <details className="fold">
              <summary>Disable the account</summary>
              <p className="small">{person.name} can no longer sign in. Their records, signatures and training stay as they are, and the account can be enabled again.</p>
              <Reasoned action={disableAction.bind(null, person.id)} label="Disable" warn confirm={`Disable the account of ${person.name}? They can no longer sign in.`} />
            </details>
          )
        ) : (
          <>
            <h3 className="sub">Enable the account</h3>
            <Reasoned action={enableAction.bind(null, person.id)} label="Enable" />
          </>
        )}
      </Section>

      <Section title="Account history" count={history.length}>
        <Table
          rows={history}
          keyOf={(a) => a.seq}
          empty="Nothing recorded yet."
          columns={[
            { label: "When", width: "12rem", cell: (a) => <span className="small">{showTime(a.at)}</span> },
            { label: "Who", width: "12rem", cell: (a) => a.actor_name },
            { label: "What", cell: (a) => (<><b>{a.action}</b><div className="small">{datesIn(a.summary)}</div>{a.reason ? <div className="small muted">Reason: {a.reason}</div> : null}</>) },
          ]}
        />
      </Section>
    </>
  );
}
