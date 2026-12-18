/**
 * Schema 15: batch release and non-conformance (RL-01 to RL-12), as QAS012 describes them. A batch on its way to the market
 * and a product that fails a requirement are quality records like a CAPA or a complaint: their numbers, journals and
 * documents are in the qa_ tables, and the people who work on them are in rc_team.
 *
 * What only a release has is here: the batch and its receipt (br_releases), each decision on it (br_decisions), each step
 * with the time it was really taken (br_events), the people the QA Manager named in writing to release in his absence
 * (br_delegates), and the holds put on released stock (br_holds). What only a non-conformance report has: the report
 * itself (nc_reports), the stock it sets apart (nc_lines), each disposition (nc_dispositions) and its steps (nc_events).
 *
 * Decisions, dispositions and steps are only ever added. A step written by mistake is struck out, with a reason, and stays
 * in sight. The rules that protect the record are triggers, as everywhere in AEGIS.
 */
import { handIn } from "./hands-schema.ts";

export const RELEASE_TABLES = ["br_releases", "br_decisions", "br_events", "br_delegates", "br_holds", "nc_reports", "nc_lines", "nc_dispositions", "nc_events"] as const;

const approver = (column: string) => `EXISTS (SELECT 1 FROM user_roles r WHERE r.user_id = ${column} AND r.role = 'quality_approver')`;
const ended = (record: string) => `(SELECT state FROM qa_records WHERE id = ${record}) IN ('closed', 'rejected', 'withdrawn')`;
const brStep = (record: string, kind: string) => `EXISTS (SELECT 1 FROM br_events e WHERE e.record_id = ${record} AND e.kind = '${kind}' AND e.struck_at IS NULL)`;
const ncStep = (record: string, kind: string) => `EXISTS (SELECT 1 FROM nc_events e WHERE e.record_id = ${record} AND e.kind = '${kind}' AND e.struck_at IS NULL)`;
const lastDecision = (record: string, column: string) => `(SELECT d.${column} FROM br_decisions d WHERE d.record_id = ${record} ORDER BY d.no DESC LIMIT 1)`;
const lastDisposition = (record: string) => `(SELECT d.disposition FROM nc_dispositions d WHERE d.record_id = ${record} ORDER BY d.no DESC LIMIT 1)`;
const stageOf = (record: string) => `(SELECT stage FROM nc_reports WHERE record_id = ${record})`;
/**
 * A non-conformance report on this release that still keeps its stock out of saleable stock: it is not withdrawn, and it is
 * still open or it did not end in "release" (RL-08, RL-11).
 */
export const reportStops = (release: string) => `EXISTS (SELECT 1 FROM nc_reports n JOIN qa_records q ON q.id = n.record_id WHERE n.release_id = ${release}
  AND q.state <> 'withdrawn' AND (q.state <> 'closed' OR ${lastDisposition("n.record_id")} IS NOT 'release'))`;
const delegate = (user: string) => `EXISTS (SELECT 1 FROM br_delegates g WHERE g.user_id = ${user} AND g.ended_at IS NULL)`;
/** The same columns before and after, whatever else moved. */
const moved = (...columns: string[]) => columns.map((c) => `NEW.${c} IS NOT OLD.${c}`).join(" OR ");
/** The month a pack expires, from the MM/YYYY printed on it, against the month of a moment. */
const expiryMonth = (column: string) => `(substr(${column}, 4, 4) || '-' || substr(${column}, 1, 2))`;

/** The nine checks of the Batch Release Checklist (QAS012, step 4), and the six of the receipt (step 2). */
export const CHECK_COUNT = 9;
export const RECEIPT_COUNT = 6;

const TABLES = `CREATE TABLE br_releases (
  record_id INTEGER PRIMARY KEY REFERENCES qa_records(id),
  product TEXT NOT NULL COLLATE NOCASE CHECK (length(trim(product)) >= 2),
  strength TEXT NOT NULL DEFAULT '',
  form TEXT NOT NULL DEFAULT '',
  pack TEXT NOT NULL DEFAULT '',
  maker TEXT NOT NULL CHECK (length(trim(maker)) >= 2),
  batch TEXT NOT NULL COLLATE NOCASE CHECK (length(trim(batch)) >= 1),
  quantity INTEGER NOT NULL CHECK (quantity >= 1),
  unit TEXT NOT NULL CHECK (length(trim(unit)) >= 2),
  made_on TEXT NOT NULL DEFAULT '',
  expiry TEXT NOT NULL CHECK (expiry GLOB '[01][0-9]/20[0-9][0-9]'),
  arrived_at TEXT NOT NULL,
  delivery_ref TEXT NOT NULL DEFAULT '',
  receipt TEXT NOT NULL DEFAULT '{}',
  receipt_at TEXT,
  receipt_by INTEGER REFERENCES users(id),
  checklist TEXT NOT NULL DEFAULT '{}',
  check_no INTEGER NOT NULL DEFAULT 0 CHECK (check_no >= 0),
  checked_at TEXT,
  checked_by INTEGER REFERENCES users(id),
  stocked_at TEXT,
  stocked_by INTEGER REFERENCES users(id),
  stocked_qty INTEGER CHECK (stocked_qty >= 1),
  stock_ref TEXT NOT NULL DEFAULT '',
  CHECK (${expiryMonth("expiry")} >= substr(arrived_at, 1, 7)),
  CHECK ((receipt_at IS NULL) = (receipt_by IS NULL)),
  CHECK ((checked_at IS NULL) = (checked_by IS NULL)),
  CHECK ((stocked_at IS NULL) = (stocked_by IS NULL) AND (stocked_at IS NULL) = (stocked_qty IS NULL)),
  CHECK (stocked_qty IS NULL OR stocked_qty <= quantity)
);
CREATE INDEX br_releases_by_batch ON br_releases(product, batch);
CREATE TABLE br_decisions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  record_id INTEGER NOT NULL REFERENCES qa_records(id),
  no INTEGER NOT NULL CHECK (no >= 1),
  check_no INTEGER NOT NULL CHECK (check_no >= 1),
  decision TEXT NOT NULL CHECK (decision IN ('released', 'rejected', 'held')),
  reason TEXT NOT NULL CHECK (length(trim(reason)) >= 5),
  waiting_for TEXT NOT NULL DEFAULT '',
  delegate INTEGER NOT NULL DEFAULT 0 CHECK (delegate IN (0, 1)),
  at TEXT NOT NULL,
  by_id INTEGER NOT NULL REFERENCES users(id),
  recorded_at TEXT NOT NULL,
  UNIQUE (record_id, no),
  UNIQUE (record_id, check_no),
  CHECK (decision <> 'held' OR length(trim(waiting_for)) >= 5)
);
CREATE TABLE br_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  record_id INTEGER NOT NULL REFERENCES qa_records(id),
  kind TEXT NOT NULL,
  at TEXT NOT NULL,
  ref TEXT NOT NULL DEFAULT '',
  detail TEXT NOT NULL DEFAULT '',
  by_id INTEGER NOT NULL REFERENCES users(id),
  recorded_at TEXT NOT NULL,
  journal_id INTEGER NOT NULL REFERENCES qa_journal(id),
  struck_at TEXT,
  struck_by INTEGER REFERENCES users(id),
  struck_reason TEXT
);
CREATE INDEX br_events_by_record ON br_events(record_id, kind);
CREATE TABLE br_delegates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  letter TEXT NOT NULL CHECK (length(trim(letter)) >= 3),
  named_at TEXT NOT NULL,
  named_by INTEGER NOT NULL REFERENCES users(id),
  ended_at TEXT,
  ended_by INTEGER REFERENCES users(id),
  ended_reason TEXT
);
CREATE UNIQUE INDEX br_delegates_once ON br_delegates(user_id) WHERE ended_at IS NULL;
CREATE TABLE br_holds (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  record_id INTEGER NOT NULL REFERENCES qa_records(id),
  at TEXT NOT NULL,
  by_id INTEGER NOT NULL REFERENCES users(id),
  reason TEXT NOT NULL CHECK (length(trim(reason)) >= 5),
  source_ref TEXT NOT NULL DEFAULT '',
  recorded_at TEXT NOT NULL,
  lifted_at TEXT,
  lifted_by INTEGER REFERENCES users(id),
  lift_reason TEXT,
  ncr_id INTEGER REFERENCES qa_records(id),
  CHECK (lifted_at IS NULL OR ncr_id IS NULL)
);
CREATE UNIQUE INDEX br_holds_one_open ON br_holds(record_id) WHERE lifted_at IS NULL AND ncr_id IS NULL;
CREATE TABLE nc_reports (
  record_id INTEGER PRIMARY KEY REFERENCES qa_records(id),
  found_at TEXT NOT NULL,
  finder_id INTEGER NOT NULL REFERENCES users(id),
  stage TEXT NOT NULL CHECK (stage IN ('receipt', 'release', 'storage', 'return', 'recall', 'falsified')),
  product TEXT NOT NULL COLLATE NOCASE CHECK (length(trim(product)) >= 2),
  strength TEXT NOT NULL DEFAULT '',
  maker TEXT NOT NULL DEFAULT '',
  failed TEXT NOT NULL CHECK (length(trim(failed)) >= 5),
  against TEXT NOT NULL CHECK (length(trim(against)) >= 2),
  placed TEXT NOT NULL CHECK (placed IN ('receiving', 'quarantine', 'damaged', 'returned', 'recalled', 'locked')),
  release_id INTEGER REFERENCES qa_records(id),
  links TEXT NOT NULL DEFAULT '',
  risk TEXT NOT NULL DEFAULT '',
  others TEXT NOT NULL DEFAULT '',
  others_held INTEGER CHECK (others_held IN (0, 1)),
  told TEXT NOT NULL DEFAULT '',
  assessed_at TEXT,
  assessed_by INTEGER REFERENCES users(id),
  investigation TEXT NOT NULL DEFAULT '{}',
  CHECK ((assessed_at IS NULL) = (assessed_by IS NULL)),
  CHECK (assessed_at IS NULL OR (length(trim(risk)) >= 5 AND others_held IS NOT NULL AND length(trim(told)) >= 2)),
  CHECK (stage <> 'falsified' OR placed = 'locked')
);
CREATE INDEX nc_reports_by_product ON nc_reports(product, found_at);
CREATE INDEX nc_reports_by_release ON nc_reports(release_id);
CREATE TABLE nc_lines (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  record_id INTEGER NOT NULL REFERENCES qa_records(id),
  batch TEXT NOT NULL COLLATE NOCASE CHECK (length(trim(batch)) >= 1),
  quantity INTEGER NOT NULL CHECK (quantity >= 1),
  unit TEXT NOT NULL CHECK (length(trim(unit)) >= 2),
  expiry TEXT NOT NULL DEFAULT '' CHECK (expiry = '' OR expiry GLOB '[01][0-9]/20[0-9][0-9]'),
  added_at TEXT NOT NULL,
  added_by INTEGER NOT NULL REFERENCES users(id),
  UNIQUE (record_id, batch)
);
CREATE TABLE nc_dispositions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  record_id INTEGER NOT NULL REFERENCES qa_records(id),
  no INTEGER NOT NULL CHECK (no >= 1),
  disposition TEXT NOT NULL CHECK (disposition IN ('release', 'return', 'destroy', 'authority')),
  reason TEXT NOT NULL CHECK (length(trim(reason)) >= 5),
  at TEXT NOT NULL,
  by_id INTEGER NOT NULL REFERENCES users(id),
  recorded_at TEXT NOT NULL,
  UNIQUE (record_id, no)
);
CREATE TABLE nc_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  record_id INTEGER NOT NULL REFERENCES qa_records(id),
  kind TEXT NOT NULL,
  at TEXT NOT NULL,
  ref TEXT NOT NULL DEFAULT '',
  detail TEXT NOT NULL DEFAULT '',
  by_id INTEGER NOT NULL REFERENCES users(id),
  recorded_at TEXT NOT NULL,
  journal_id INTEGER NOT NULL REFERENCES qa_journal(id),
  struck_at TEXT,
  struck_by INTEGER REFERENCES users(id),
  struck_reason TEXT
);
CREATE INDEX nc_events_by_record ON nc_events(record_id, kind);`;

/** What the batch is, as it arrived. Fixed once its checklist is finished. */
const BATCH = ["product", "strength", "form", "pack", "maker", "batch", "quantity", "unit", "made_on", "expiry", "arrived_at", "delivery_ref"];
/** What was reported, fixed once the report was assessed. */
const REPORTED = ["found_at", "finder_id", "stage", "product", "strength", "maker", "failed", "against", "release_id"];
const ALL_ANSWERED = (column: string, count: number, ok: string) => `((SELECT COUNT(*) FROM json_each(${column})) = ${count} AND NOT EXISTS (SELECT 1 FROM json_each(${column}) j WHERE json_extract(j.value, '$.answer') NOT IN (${ok})))`;

export const RELEASE_RULES = `${RELEASE_TABLES.map((t) => `CREATE TRIGGER ${t}_no_delete BEFORE DELETE ON ${t}
BEGIN SELECT RAISE(ABORT, 'A release, a non-conformance and their records are never deleted.'); END;`).join("\n")}
${["br_decisions", "br_events", "nc_lines", "nc_dispositions", "nc_events"].map((t) => `CREATE TRIGGER ${t}_ended_no_more BEFORE INSERT ON ${t} WHEN ${ended("NEW.record_id")}
BEGIN SELECT RAISE(ABORT, 'A closed record is never changed.'); END;`).join("\n")}
${["br_releases", "br_events", "nc_reports", "nc_lines", "nc_events"].map((t) => `CREATE TRIGGER ${t}_ended_locked BEFORE UPDATE ON ${t} WHEN ${ended("OLD.record_id")}
BEGIN SELECT RAISE(ABORT, 'A closed record is never changed.'); END;`).join("\n")}
${[["br_decisions", "A decision is never changed. A later one is added."], ["nc_dispositions", "A disposition is never changed. A later one is added."]].map(([t, text]) => `CREATE TRIGGER ${t}_no_change BEFORE UPDATE ON ${t}
BEGIN SELECT RAISE(ABORT, '${text}'); END;`).join("\n")}
-- RL-01: a batch is never received after its expiry, and what it is never changes once its checklist is finished.
CREATE TRIGGER br_releases_batch_locked BEFORE UPDATE ON br_releases
WHEN NEW.record_id IS NOT OLD.record_id OR ((OLD.checked_at IS NOT NULL OR EXISTS (SELECT 1 FROM br_decisions d WHERE d.record_id = OLD.record_id)) AND (${moved(...BATCH)}))
BEGIN SELECT RAISE(ABORT, 'The checklist stands on what the batch is, so that is never rewritten.'); END;
-- RL-02: the receipt check is written by somebody of the store, once, before the checklist.
CREATE TRIGGER br_releases_receipt BEFORE UPDATE OF receipt_at ON br_releases
WHEN OLD.receipt_at IS NOT NULL OR NEW.receipt_at IS NULL OR NOT ${ALL_ANSWERED("NEW.receipt", RECEIPT_COUNT, "'yes', 'no'")}
BEGIN SELECT RAISE(ABORT, 'The receipt is checked once, every line of it.'); END;
CREATE TRIGGER br_releases_receipt_locked BEFORE UPDATE ON br_releases
WHEN OLD.receipt_at IS NOT NULL AND (${moved("receipt", "receipt_at", "receipt_by")})
BEGIN SELECT RAISE(ABORT, 'The receipt was checked, so its check, who made it and when, are never rewritten.'); END;
-- RL-04: the checklist is finished on a complete batch file and a checked receipt, every line answered, and then it is locked.
CREATE TRIGGER br_releases_checked BEFORE UPDATE OF checked_at ON br_releases
WHEN NEW.checked_at IS NOT NULL AND OLD.checked_at IS NULL AND (NEW.receipt_at IS NULL OR NOT ${brStep("NEW.record_id", "file_complete")} OR NEW.check_no <> OLD.check_no + 1
  OR NOT ${ALL_ANSWERED("NEW.checklist", CHECK_COUNT, "'yes', 'no', 'na'")} OR (SELECT state FROM qa_records WHERE id = NEW.record_id) NOT IN ('review', 'held'))
BEGIN SELECT RAISE(ABORT, 'The checklist is finished on a complete batch file and a checked receipt, with every line answered.'); END;
CREATE TRIGGER br_releases_checklist_locked BEFORE UPDATE ON br_releases
WHEN (OLD.checked_at IS NOT NULL AND NEW.checked_at IS NOT NULL AND (${moved("checklist", "checked_by", "check_no", "checked_at")}))
  OR (OLD.checked_at IS NOT NULL AND NEW.checked_at IS NULL AND (${lastDecision("OLD.record_id", "decision")} IS NOT 'held' OR ${lastDecision("OLD.record_id", "check_no")} IS NOT OLD.check_no OR ${moved("checklist", "check_no")}))
  OR (OLD.checked_at IS NULL AND NEW.check_no IS NOT OLD.check_no AND NEW.checked_at IS NULL)
BEGIN SELECT RAISE(ABORT, 'A finished checklist is never rewritten. Only a hold opens it again.'); END;
-- RL-05: one decision on each finished checklist, by the QA Manager who did not complete it, or by a QA delegate named in
-- writing; never by whoever checked the receipt. A batch is released only when every line is yes or not applicable.
CREATE TRIGGER br_decisions_by_quality BEFORE INSERT ON br_decisions
WHEN (SELECT state FROM qa_records WHERE id = NEW.record_id) <> 'decide' OR (SELECT checked_at FROM br_releases WHERE record_id = NEW.record_id) IS NULL
  OR NEW.check_no IS NOT (SELECT check_no FROM br_releases WHERE record_id = NEW.record_id) OR NEW.by_id IS (SELECT receipt_by FROM br_releases WHERE record_id = NEW.record_id)
  OR (NEW.delegate = 0 AND (NOT ${approver("NEW.by_id")} OR NEW.by_id IS (SELECT checked_by FROM br_releases WHERE record_id = NEW.record_id)))
  OR (NEW.delegate = 1 AND NOT ${delegate("NEW.by_id")})
BEGIN SELECT RAISE(ABORT, 'A batch is decided by the QA Manager who did not complete its checklist, or by a QA delegate named in writing, and never by whoever checked its receipt.'); END;
CREATE TRIGGER br_decisions_released_only_clean BEFORE INSERT ON br_decisions
WHEN NEW.decision = 'released' AND NOT ${ALL_ANSWERED("(SELECT checklist FROM br_releases WHERE record_id = NEW.record_id)", CHECK_COUNT, "'yes', 'na'")}
BEGIN SELECT RAISE(ABORT, 'A batch is released only when every check is answered yes or not applicable. There is no conditional release.'); END;
-- RL-07: into saleable stock only on a signed release, never more than arrived, and then never moved again.
CREATE TRIGGER br_releases_stocked BEFORE UPDATE ON br_releases
WHEN (OLD.stocked_at IS NOT NULL AND (${moved("stocked_at", "stocked_by", "stocked_qty", "stock_ref")}))
  OR (NEW.stocked_at IS NOT NULL AND OLD.stocked_at IS NULL AND ${lastDecision("NEW.record_id", "decision")} IS NOT 'released')
BEGIN SELECT RAISE(ABORT, 'A batch goes into saleable stock only after its release is signed, and that is never rewritten.'); END;
-- RL-08, RL-11: stock a non-conformance report has set apart stays out until that report releases it.
CREATE TRIGGER br_releases_stocked_no_report BEFORE UPDATE OF stocked_at ON br_releases
WHEN NEW.stocked_at IS NOT NULL AND OLD.stocked_at IS NULL AND ${reportStops("NEW.record_id")}
BEGIN SELECT RAISE(ABORT, 'A non-conformance report has this stock set apart, and has not released it.'); END;
-- RL-03: a step keeps the time it was taken. It is only struck out, once, with a reason.
CREATE TRIGGER br_events_locked BEFORE UPDATE ON br_events
WHEN OLD.struck_at IS NOT NULL OR NEW.struck_at IS NULL OR NEW.struck_by IS NULL OR length(trim(COALESCE(NEW.struck_reason, ''))) < 5 OR ${moved("record_id", "kind", "at", "ref", "detail", "by_id", "recorded_at", "journal_id")}
BEGIN SELECT RAISE(ABORT, 'A step is never changed. It is struck out with a reason, and written again.'); END;
CREATE TRIGGER br_events_file_stands BEFORE UPDATE OF struck_at ON br_events
WHEN OLD.kind IN ('file_complete', 'registration') AND (SELECT checked_at FROM br_releases WHERE record_id = OLD.record_id) IS NOT NULL
BEGIN SELECT RAISE(ABORT, 'The checklist stands on that step, so it stays.'); END;
CREATE TRIGGER br_events_order BEFORE INSERT ON br_events
WHEN (NEW.kind = 'file_complete' AND NOT ${brStep("NEW.record_id", "registration")})
  OR (NEW.kind = 'manager_review' AND (${lastDecision("NEW.record_id", "delegate")} IS NOT 1 OR ${lastDecision("NEW.record_id", "decision")} IS NOT 'released' OR NOT ${approver("NEW.by_id")} OR NEW.by_id IS ${lastDecision("NEW.record_id", "by_id")}))
BEGIN SELECT RAISE(ABORT, 'The batch file is complete once Regulatory Affairs confirmed the registration, and a delegate''s release is reviewed by the QA Manager.'); END;
-- RL-06: a QA delegate is named in writing by the QA Manager, and leaves with a reason.
CREATE TRIGGER br_delegates_named BEFORE INSERT ON br_delegates
WHEN NOT ${approver("NEW.named_by")} OR NEW.named_by = NEW.user_id OR NEW.ended_at IS NOT NULL
BEGIN SELECT RAISE(ABORT, 'A QA delegate is named in writing by the QA Manager.'); END;
CREATE TRIGGER br_delegates_locked BEFORE UPDATE ON br_delegates
WHEN OLD.ended_at IS NOT NULL OR ${moved("user_id", "letter", "named_at", "named_by")} OR NEW.ended_at IS NULL OR NOT ${approver("NEW.ended_by")} OR length(trim(COALESCE(NEW.ended_reason, ''))) < 5
BEGIN SELECT RAISE(ABORT, 'A QA delegate leaves by the QA Manager''s word, with a reason, and stays in sight.'); END;
-- RL-08: only released stock is put on hold. A Quality Approver lifts the hold, or a non-conformance report takes the stock.
CREATE TRIGGER br_holds_released BEFORE INSERT ON br_holds
WHEN ${lastDecision("NEW.record_id", "decision")} IS NOT 'released' OR NEW.lifted_at IS NOT NULL OR NEW.ncr_id IS NOT NULL OR (SELECT state FROM qa_records WHERE id = NEW.record_id) NOT IN ('stock', 'closed')
BEGIN SELECT RAISE(ABORT, 'Only a released batch is put on hold.'); END;
CREATE TRIGGER br_holds_locked BEFORE UPDATE ON br_holds
WHEN OLD.lifted_at IS NOT NULL OR OLD.ncr_id IS NOT NULL OR ${moved("record_id", "at", "by_id", "reason", "source_ref", "recorded_at")}
  OR (NEW.lifted_at IS NOT NULL AND (NOT ${approver("NEW.lifted_by")} OR length(trim(COALESCE(NEW.lift_reason, ''))) < 5))
  OR (NEW.ncr_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM nc_reports n WHERE n.record_id = NEW.ncr_id AND n.release_id = NEW.record_id))
BEGIN SELECT RAISE(ABORT, 'A hold is lifted by a Quality Approver with a reason, or taken by a non-conformance report on that batch.'); END;
-- RL-07: what must be true before a release closes or ends rejected, whatever the screen says.
CREATE TRIGGER qa_records_release_done BEFORE UPDATE OF state ON qa_records
WHEN NEW.kind = 'release' AND NEW.state = 'closed' AND (${lastDecision("NEW.id", "decision")} IS NOT 'released' OR (SELECT stocked_at FROM br_releases WHERE record_id = NEW.id) IS NULL
  OR (${lastDecision("NEW.id", "delegate")} = 1 AND NOT ${brStep("NEW.id", "manager_review")}))
BEGIN SELECT RAISE(ABORT, 'A release closes when the batch is in saleable stock and, for a delegate''s release, the QA Manager has reviewed it.'); END;
CREATE TRIGGER qa_records_release_rejected BEFORE UPDATE OF state ON qa_records
WHEN NEW.kind = 'release' AND NEW.state = 'rejected' AND (${lastDecision("NEW.id", "decision")} IS NOT 'rejected' OR NOT EXISTS (SELECT 1 FROM nc_reports n WHERE n.release_id = NEW.id))
BEGIN SELECT RAISE(ABORT, 'A rejected batch ends with its non-conformance report.'); END;
-- RL-01: a batch entered by mistake is withdrawn by a Quality Approver, before anybody decided on it.
CREATE TRIGGER qa_records_release_withdrawn BEFORE UPDATE OF state ON qa_records
WHEN NEW.kind = 'release' AND NEW.state = 'withdrawn' AND (NOT ${approver("NEW.closed_by")} OR EXISTS (SELECT 1 FROM br_decisions d WHERE d.record_id = NEW.id))
BEGIN SELECT RAISE(ABORT, 'A batch is withdrawn from the register by a Quality Approver, before it is decided.'); END;
-- RL-09: what was reported is fixed once it was assessed. A suspected falsified product is locked away.
CREATE TRIGGER nc_reports_locked BEFORE UPDATE ON nc_reports
WHEN NEW.record_id IS NOT OLD.record_id OR (OLD.assessed_at IS NOT NULL AND (${moved(...REPORTED, "risk", "others", "others_held", "told", "assessed_at", "assessed_by")}))
BEGIN SELECT RAISE(ABORT, 'The report was assessed, so what it says is never rewritten.'); END;
-- RL-10: assessed by a Quality Approver who does not own it.
CREATE TRIGGER nc_reports_assessed BEFORE UPDATE OF assessed_at ON nc_reports
WHEN NEW.assessed_at IS NOT NULL AND OLD.assessed_at IS NULL AND (NEW.assessed_by = (SELECT owner_id FROM qa_records WHERE id = NEW.record_id) OR ${handIn("NEW.assessed_by", "NEW.record_id")} OR NOT ${approver("NEW.assessed_by")}
  OR NOT EXISTS (SELECT 1 FROM nc_lines l WHERE l.record_id = NEW.record_id))
BEGIN SELECT RAISE(ABORT, 'A report is assessed by a Quality Approver who does not own it, once the stock it sets apart is listed.'); END;
CREATE TRIGGER nc_reports_investigated BEFORE UPDATE OF investigation ON nc_reports
WHEN NEW.investigation IS NOT OLD.investigation AND (OLD.assessed_at IS NULL OR ${ncStep("OLD.record_id", "report")})
BEGIN SELECT RAISE(ABORT, 'The investigation follows the assessment, and is locked once it is finished.'); END;
${["INSERT", "UPDATE"].map((on) => `CREATE TRIGGER nc_lines_until_decided_${on.toLowerCase()} BEFORE ${on} ON nc_lines WHEN EXISTS (SELECT 1 FROM nc_dispositions d WHERE d.record_id = NEW.record_id)
BEGIN SELECT RAISE(ABORT, 'The stock is decided on, so its list is locked.'); END;`).join("\n")}
CREATE TRIGGER nc_lines_locked BEFORE UPDATE ON nc_lines WHEN ${moved("record_id", "added_at", "added_by")}
BEGIN SELECT RAISE(ABORT, 'Who set the stock apart, and when, never changes.'); END;
-- RL-10: the report was assessed on the stock it lists, so a line is never rewritten after that. Stock found later is still
-- added, as a line of its own, until the stock is decided on.
CREATE TRIGGER nc_lines_assessed_locked BEFORE UPDATE ON nc_lines
WHEN (SELECT assessed_at FROM nc_reports WHERE record_id = OLD.record_id) IS NOT NULL
BEGIN SELECT RAISE(ABORT, 'The report was assessed on this stock, so the line is never rewritten. Add stock found later as a new batch.'); END;
-- RL-11: decided by a Quality Approver who does not own it, on the finished investigation. Stock is released only from
-- quarantine or a return, a suspected falsified product never, and it is always reported to the Authority.
CREATE TRIGGER nc_dispositions_by_quality BEFORE INSERT ON nc_dispositions
WHEN NEW.by_id = (SELECT owner_id FROM qa_records WHERE id = NEW.record_id) OR ${handIn("NEW.by_id", "NEW.record_id")} OR NOT ${approver("NEW.by_id")} OR (SELECT assessed_at FROM nc_reports WHERE record_id = NEW.record_id) IS NULL
  OR NOT ${ncStep("NEW.record_id", "report")} OR ${ncStep("NEW.record_id", "done")}
BEGIN SELECT RAISE(ABORT, 'The stock is decided on by a Quality Approver who does not own the report, on the finished investigation, until it is carried out.'); END;
CREATE TRIGGER nc_dispositions_safe BEFORE INSERT ON nc_dispositions
WHEN (NEW.disposition = 'release' AND ${stageOf("NEW.record_id")} NOT IN ('receipt', 'release', 'return')) OR (${stageOf("NEW.record_id")} = 'falsified' AND NEW.disposition <> 'authority')
BEGIN SELECT RAISE(ABORT, 'Stock is released only from quarantine or a return, and a suspected falsified product only goes to the Authority.'); END;
-- RL-05, RL-11: a batch the QA Manager rejected is never released through its report.
CREATE TRIGGER nc_dispositions_not_rejected BEFORE INSERT ON nc_dispositions
WHEN NEW.disposition = 'release' AND EXISTS (SELECT 1 FROM br_decisions d WHERE d.record_id = (SELECT release_id FROM nc_reports WHERE record_id = NEW.record_id) AND d.decision = 'rejected')
BEGIN SELECT RAISE(ABORT, 'The QA Manager rejected this batch, so its report never releases it.'); END;
-- RL-11: a step keeps the time it was taken. It is only struck out, once, with a reason.
CREATE TRIGGER nc_events_locked BEFORE UPDATE ON nc_events
WHEN OLD.struck_at IS NOT NULL OR NEW.struck_at IS NULL OR NEW.struck_by IS NULL OR length(trim(COALESCE(NEW.struck_reason, ''))) < 5 OR ${moved("record_id", "kind", "at", "ref", "detail", "by_id", "recorded_at", "journal_id")}
BEGIN SELECT RAISE(ABORT, 'A step is never changed. It is struck out with a reason, and written again.'); END;
CREATE TRIGGER nc_events_report_stands BEFORE UPDATE OF struck_at ON nc_events
WHEN OLD.kind = 'report' AND EXISTS (SELECT 1 FROM nc_dispositions d WHERE d.record_id = OLD.record_id)
BEGIN SELECT RAISE(ABORT, 'The stock was decided on that report, so the report stays.'); END;
CREATE TRIGGER nc_events_order BEFORE INSERT ON nc_events
WHEN (NEW.kind IN ('done', 'applied', 'reconciled') AND NOT EXISTS (SELECT 1 FROM nc_dispositions d WHERE d.record_id = NEW.record_id))
  OR (NEW.kind = 'done' AND ${lastDisposition("NEW.record_id")} = 'destroy' AND NOT ${ncStep("NEW.record_id", "applied")})
  OR (NEW.kind = 'reconciled' AND (NOT ${ncStep("NEW.record_id", "done")} OR NOT ${approver("NEW.by_id")}))
  OR (NEW.kind = 'report' AND (SELECT assessed_at FROM nc_reports WHERE record_id = NEW.record_id) IS NULL)
BEGIN SELECT RAISE(ABORT, 'Stock is destroyed only through the Authority, and reconciled by a Quality Approver once the disposition is carried out.'); END;
-- RL-12: what must be true before a report closes, whatever the screen says.
CREATE TRIGGER qa_records_nonconformance_done BEFORE UPDATE OF state ON qa_records
WHEN NEW.kind = 'nonconformance' AND NEW.state = 'closed' AND (${lastDisposition("NEW.id")} IS NULL OR NOT ${ncStep("NEW.id", "report")} OR NOT ${ncStep("NEW.id", "reconciled")}
  OR NOT EXISTS (SELECT 1 FROM nc_events e JOIN qa_documents d ON d.journal_id = e.journal_id WHERE e.record_id = NEW.id AND e.kind = 'done' AND e.struck_at IS NULL)
  OR (NOT ${ncStep("NEW.id", "no_capa")} AND NOT ${ncStep("NEW.id", "covered")} AND NOT EXISTS (SELECT 1 FROM ca_capas a JOIN qa_records q ON q.id = a.record_id WHERE q.state <> 'cancelled' AND instr(upper(a.source_ref), upper(NEW.number)) > 0))
  OR (${lastDisposition("NEW.id")} = 'authority' AND NOT ${ncStep("NEW.id", "authority")})
  OR (${stageOf("NEW.id")} = 'falsified' AND (NOT ${ncStep("NEW.id", "suspended")} OR NOT ${ncStep("NEW.id", "declaration")})))
BEGIN SELECT RAISE(ABORT, 'A report closes when its disposition is carried out with evidence, the quantities reconcile and its CAPA is settled.'); END;
CREATE TRIGGER qa_records_nonconformance_withdrawn BEFORE UPDATE OF state ON qa_records
WHEN NEW.kind = 'nonconformance' AND NEW.state = 'withdrawn' AND (NEW.closed_by = NEW.owner_id OR NOT ${approver("NEW.closed_by")} OR EXISTS (SELECT 1 FROM nc_dispositions d WHERE d.record_id = NEW.id)
  OR ${stageOf("NEW.id")} = 'falsified' OR (SELECT release_id FROM nc_reports WHERE record_id = NEW.id) IN (SELECT d.record_id FROM br_decisions d WHERE d.decision = 'rejected'))
BEGIN SELECT RAISE(ABORT, 'That report goes on to its end. It cannot be withdrawn.'); END;`;

export const RELEASES = `${TABLES}
${RELEASE_RULES}`;
