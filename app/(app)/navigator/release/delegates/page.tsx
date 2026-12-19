import { redirect } from "next/navigation";
import { isQuality } from "@/lib/quality-record";
import { delegatesOf } from "@/lib/release";
import { can } from "@/lib/users";
import { db, requireUser } from "@/server/context";
import { RELEASES } from "@/server/modules";
import { Section } from "@/ui/bar";
import { ActionForm } from "@/ui/client";
import { Pick, Reason } from "@/ui/issue-forms";
import { Lines, Long, qualityPeople, Send } from "@/ui/quality-forms";
import { RefreshButton } from "@/ui/refresh";
import { clock } from "@/ui/step-parts";
import { Table } from "@/ui/ui";
import { endDelegateAction, nameDelegateAction } from "../actions";

export const metadata = { title: "QA Delegates" };

/** RL-06: the QA Manager names in writing who releases batches in his absence. Quality reads the list; a Quality Approver writes it. */
export default async function Delegates() {
  const user = await requireUser();
  if (!isQuality(user)) redirect(RELEASES);
  const store = db();
  const writes = can(user, "approveQuality");
  const list = delegatesOf(store);
  const named = new Set(list.filter((d) => !d.ended_at).map((d) => d.user_id));
  const choices = qualityPeople(store).filter((p) => !named.has(Number(p.value)) && Number(p.value) !== user.id);
  return (
    <>
      <Section title="QA Delegates" count={named.size} tools={<RefreshButton />}>
        <p>A QA delegate releases, rejects or holds a batch while the QA Manager is away, as QAS012 allows. The QA Manager reviews each release a delegate signed when the QA Manager is back, and the release closes only after it.</p>
        <Table
          rows={list}
          keyOf={(d) => d.id}
          empty="No QA delegate is named."
          dim={(d) => !!d.ended_at}
          columns={[
            {
              label: "Delegate",
              width: "28%",
              cell: (d) => (
                <>
                  <b>{d.name}</b>
                  {d.ended_at ? <div className="small">Ended {clock(d.ended_at)}, by {d.ended_by}: {d.ended_reason}</div> : writes ? (
                    <details className="noprint">
                      <summary className="small">End the naming</summary>
                      <ActionForm action={endDelegateAction.bind(null, d.id)} confirm={`End ${d.name}'s naming as QA delegate?`}>
                        <Reason />
                        <Send small warn>End it</Send>
                      </ActionForm>
                    </details>
                  ) : null}
                </>
              ),
            },
            { label: "The letter that names them", cell: (d) => <Lines>{d.letter}</Lines> },
            { label: "Named", width: "22%", cell: (d) => <>{clock(d.named_at)}<div className="small">by {d.named_by}</div></> },
          ]}
        />
      </Section>
      {writes ? (
        <Section title="Name a QA Delegate">
          {choices.length ? (
            <ActionForm action={nameDelegateAction}>
              <Pick name="person" label="Who" hint="A person of Quality, trained in QAS012, who did not complete the batch's checklist when they decide on it." value={null} options={choices} required />
              <Long name="letter" label="The letter that names them" hint="Its reference, and when they may sign: such as during the QA Manager's leave." rows={2} max={2000} required />
              <Send>Name the delegate</Send>
            </ActionForm>
          ) : (
            <p className="muted">Every other person of Quality is a QA delegate already. A person joins Quality through their role in AEGIS.</p>
          )}
        </Section>
      ) : null}
    </>
  );
}
