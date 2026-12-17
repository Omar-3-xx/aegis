import { redirect } from "next/navigation";
import { mayWrite } from "@/lib/issue-manager";
import { isQuality, nextNumber } from "@/lib/quality-record";
import { cairoDay } from "@/lib/time";
import { db, requireUser } from "@/server/context";
import { RELEASES } from "@/server/modules";
import { Section } from "@/ui/bar";
import { ActionForm } from "@/ui/client";
import { Send, Short } from "@/ui/quality-forms";
import { BatchFields } from "@/ui/release-parts";
import { openReleaseAction } from "../actions";

export const metadata = { title: "Receive a Batch" };

/** RL-01: the store, or Quality, enters a delivery as it arrives. It is in quarantine until Quality releases it. */
export default async function NewRelease() {
  const user = await requireUser();
  if (!mayWrite(user)) redirect(RELEASES);
  const store = db();
  const quality = isQuality(user);
  return (
    <Section title="Receive a Batch">
      <p>
        Enter each batch as it arrives. It goes into quarantine, and nothing of it is sold until Quality releases it. Its number will be{" "}
        <span style={{ whiteSpace: "nowrap" }}>{nextNumber(store, "release", cairoDay())}</span>.
      </p>
      <p className="note">
        <b>Check the delivery the same day</b>, on its receiving form: against the order and the delivery note, the packs and seals, and the transport temperatures. Anything wrong is reported on a non-conformance report.
      </p>
      <ActionForm action={openReleaseAction}>
        <BatchFields store={store} asks="new" />
        {quality ? (
          <details className="panel">
            <summary>It already has a number on paper</summary>
            <Short name="number" label="Its number" hint="Such as BR-2026-001. It is kept as it is. Left empty, AEGIS gives the next one." max={20} />
          </details>
        ) : null}
        <Send>Receive it into quarantine</Send>
      </ActionForm>
    </Section>
  );
}
