import { copiesTaken, lastOffHostCopy, OFF_HOST_DAYS } from "@/lib/backup-copy";
import { listBackups } from "@/lib/backup";
import { dataDir } from "@/lib/store/db";
import { showTime } from "@/lib/time";
import { can } from "@/lib/users";
import { db, requireUser } from "@/server/context";
import { BackupButtons } from "@/ui/backup-buttons";
import { Facts, PageHead, Section, Table } from "@/ui/ui";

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
  const newest = whole ? listBackups(dataDir())[0] : undefined;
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
