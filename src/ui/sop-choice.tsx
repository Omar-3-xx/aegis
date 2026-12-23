import Link from "next/link";
import { needsParent } from "@/lib/documents";
import { visibleDocuments } from "@/lib/navigator";
import { throughSop } from "@/lib/requests-todo";
import { sopOfAction } from "@/lib/request-links";
import { linkOf, requestOfAction, REQUEST_STATES, stateOf } from "@/lib/sop-requests";
import type { Db } from "@/lib/store/db";
import type { User } from "@/lib/users";
import { countOf } from "@/lib/words";
import { Pick, type Option } from "./issue-forms";
import { Short } from "./quality-forms";

/** The SOP an action changes, or a change is about (CA-10, CC-06, CC-12). Server components: no script reaches the browser from here. */

/** The documents in use that may be changed, under their department. A form is changed with its SOP. */
export const sopsInUse = (store: Db, user: User): Option[] =>
  visibleDocuments(store, user).filter((d) => d.status === "effective" && !needsParent(d.type)).map((d) => ({ value: d.code, label: `${d.code} ${d.title}`, group: d.department }));

/** CA-10: chosen from the documents in use, never written by hand. The title of a new one is asked only when it is new. */
export function SopChoice({ store, user, label, hint, none, now = null }: { store: Db; user: User; label: string; hint: string; none: string; now?: number | null }) {
  const was = now ? linkOf(store, now) : null;
  return (
    <>
      <Pick
        name="sop" label={label} hint={hint} empty={none} value={was ? (was.code ?? "new") : null}
        options={[{ value: "new", label: "A new SOP, which Sato does not have yet" }, ...sopsInUse(store, user)]}
      />
      <div className="if-new-sop">
        <Short name="newSop" label="The title of the new SOP" hint="Such as: Handling of Returned Products." value={was?.new_title} />
      </div>
    </>
  );
}

/** Where the SOP of an action has come to: its request, its issue, and who still has to sign. */
export function ThroughSop({ store, actionId, today }: { store: Db; actionId: number; today: string }) {
  const link = linkOf(store, actionId);
  if (!link) return null;
  const r = requestOfAction(store, actionId), sop = sopOfAction(store, actionId, today);
  const name = link.code ? <Link href={`/documents/${link.code}`}>{link.code} {link.title}</Link> : <>A new SOP, {link.new_title}</>;
  return (
    <div className="small">
      {link.code ? "Changes " : ""}
      {name}
      {r ? (
        <>
          : <Link href={`/documents/requests/${r.number}`}>{r.number}</Link>, {REQUEST_STATES[stateOf(r)].en.toLowerCase()}
        </>
      ) : (
        ". Its request is made when this is approved"
      )}
      {sop?.issue_id ? <>. <Link href={`/documents/${r!.issue_code}`}>{sop.label}</Link>: {countOf(sop.signed, "person has", "people have")} signed{sop.left ? `, ${sop.left} still to sign` : ""}{sop.joining ? `, ${sop.joining} in their first weeks` : ""}</> : null}.
      {sop?.over ? ` ${sop.over} The action is reported by hand.` : ""}
    </div>
  );
}

/** What the owner reads instead of a form, while the SOP is on its way: there is nothing for them to report. */
export const waitsForSop = (store: Db, actionId: number, today: string) => throughSop(store, actionId, today);
