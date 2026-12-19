import { copiesTaken, lastOffHostCopy, OFF_HOST_DAYS } from "@/lib/backup-copy";
import { listBackups } from "@/lib/backup";
import { dataDir } from "@/lib/store/db";
import { showTime } from "@/lib/time";
import { can } from "@/lib/users";
import { countOf } from "@/lib/words";
import { db, requireUser } from "@/server/context";
import { BackupButtons } from "@/ui/backup-buttons";
import { ActionForm } from "@/ui/client";
import { Facts, PageHead, Section, Table } from "@/ui/ui";
import { backupAction, restoreTestAction } from "../system/actions";

export const metadata = { title: "Backup" };

/**
 * BR-06: every person's Backup screen. A System Administrator copies the whole system; everyone else copies their
 * own record. The server decides which, in the domain (backupCopyFor), whatever this screen shows.
 */
export default async function Backup() {
  const user = await requireUser();
  const store = db();
  const whole = can(user, "runOperations");
  const copies = copiesTaken(store, user);
  const backups = whole ? listBackups(dataDir()).slice(0, 10) : [];
  const newest = backups[0];
  const offHost = whole ? lastOffHostCopy(store) : null;
  const offHostLate = whole && (!offHost || Date.now() - Date.parse(offHost) > OFF_HOST_DAYS * 86_400_000);

  return (
    <>
      <PageHead
        eyebrow={whole ? "System Administrator · the whole system" : `${user.name} · your own record`}
        title={
          <>
            A copy you keep, <em>off the system.</em>
          </>
        }
        lead={
          whole
            ? "Each copy holds the whole system: the database with every record and the audit trail, and every stored file, checked against its manifest. It holds every person's record, so keep it where only the System Administrators can reach it."
            : "Each copy holds your own record: your account, your training record and the files attached to it, what you did in AEGIS, and the notices prepared for you. Nobody else's record is in it."
        }
      />

      <Section title="Take a copy now">
        <BackupButtons scopeLabel={whole ? "the whole system" : "your own record"} />
      </Section>

      {whole ? (
        <Section title="Automatic copies">
          <Facts
            items={[
              ["Every night, on the host", newest ? `Latest backup ${newest.name}, ${showTime(newest.createdAt)}` : "No backup yet"],
              [
                "Every day, away from the host",
                offHost
                  ? `${offHostLate ? "LATE: " : ""}last copy ${showTime(offHost)}, to the laptop folder, Google Drive and any external disk with an AEGIS Backups folder`
                  : "Not set up yet: see docs/operations.md, \"The copy away from the host\"",
              ],
              ["If it stops", `AEGIS alerts the System Administrators when ${OFF_HOST_DAYS} days pass without a copy away from the host`],
            ]}
          />
        </Section>
      ) : null}

      {whole ? (
        // GEN-06: the backups are kept in one place, here; the System page links to them (the ease-of-use audit of 19 December 2026).
        <Section title="Backups on the host" count={backups.length}>
          <div className="acts" style={{ marginBottom: 12 }}>
            <ActionForm action={backupAction} className="acts">
              <button className="btn ghost" type="submit">
                Back up now
              </button>
            </ActionForm>
            <ActionForm action={restoreTestAction} className="acts">
              <button className="btn ghost" type="submit">
                Run a restore test now
              </button>
            </ActionForm>
          </div>
          <Table
            rows={backups}
            keyOf={(b) => b.name}
            empty="No backup yet. The daily job writes one every night."
            columns={[
              { label: "Backup", width: "14rem", cell: (b) => <span className="small">{b.name}</span> },
              { label: "Written", width: "12rem", cell: (b) => <span className="small">{showTime(b.createdAt)}</span> },
              { label: "Holds", cell: (b) => `${countOf(Object.values(b.counts).reduce((a, c) => a + c, 0), "record")}, ${countOf(b.files.length, "file")}, audit chain to record ${b.chainHead?.seq ?? 0}` },
            ]}
          />
          <p className="small muted">Backups are written read-only. The restore tests are kept on the System page, with the other records of the system.</p>
        </Section>
      ) : null}

      <Section title={whole ? "Copies of the whole system" : "Copies you took"} count={copies.length}>
        <Table
          rows={copies}
          keyOf={(r) => `${r.at}${r.summary}`}
          empty="No copy taken yet."
          columns={[
            { label: "When", width: "13rem", cell: (r) => showTime(r.at) },
            { label: "What happened", cell: (r) => r.summary },
          ]}
        />
      </Section>
    </>
  );
}
