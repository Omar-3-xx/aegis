import { AREAS, ASKED_FOR, type Area, type ChangeType } from "./change-control.ts";
import { headOf } from "./heads.ts";
import { mayWrite } from "./issue-manager.ts";
import { signsIn } from "./one-owner.ts";
import type { QaRecord } from "./quality-record.ts";
import { departments } from "./settings.ts";
import { ownerOf, staffDepartments } from "./sop-requests.ts";
import type { Db } from "./store/db.ts";
import { has, listUsers, type User } from "./users.ts";
import { countOf, namesOf } from "./words.ts";

/**
 * CC-13: whom a change touches. AEGIS puts a name beside each part its kind of change is always assessed for, with why: whoever
 * holds the role or heads the department, and, for documents and training, whoever owns the SOP the request names, read from
 * the training matrix. Nobody is asked before a Quality Approver sends the form, and every name can be changed.
 */
export type SopTouched = { code: string; title: string; people: number; departments: string[]; owner: User | null };
export type Suggested = { person: User; why: string };

/** The SOPs in use that the words of the request name, by code or by their whole title, with who works by them. */
export function sopsTouched(db: Db, r: Pick<QaRecord, "title" | "details" | "touches">, users = listUsers(db)): SopTouched[] {
  const said = `${r.title}\n${r.details}\n${r.touches}`.toLowerCase();
  const rows = db.prepare(
    "SELECT d.id, d.code, d.title, d.process_owner, d.department FROM documents d JOIN issues i ON i.document_id = d.id AND i.status = 'effective' WHERE d.cancelled = 0 AND d.parent_id IS NULL ORDER BY d.code",
  ).all() as { id: number; code: string; title: string; process_owner: string; department: string }[];
  const titles = db.prepare("SELECT job_title FROM matrix WHERE document_id = ?");
  return rows.filter((d) => new RegExp(`\\b${d.code.toLowerCase()}\\b`).test(said) || (d.title.length > 7 && said.includes(d.title.toLowerCase()))).map((d) => {
    const jobs = new Set((titles.all(d.id) as { job_title: string }[]).map((t) => t.job_title.toLowerCase()));
    const readers = users.filter((u) => u.status === "active" && jobs.has(u.job_title.toLowerCase()));
    return { code: d.code, title: d.title, people: readers.length, departments: [...new Set(readers.map((u) => u.department ?? "").filter(Boolean))].sort(), owner: ownerOf(db, d, users) };
  });
}

/** The departments a part of the assessment belongs to, by the words of the staff list. */
const OFFICE: Partial<Record<Area, RegExp>> = {
  quality: /quality/i, registration: /regulat|registration/i, pv: /pharmacovigilance|qppv/i, manufacturer: /toll|manufactur/i, store: /warehouse|stores?\b|logistic/i, systems: /information tech|\bit\b/i, stock: /warehouse|stores?\b|supply|planning/i,
  training: /learning|training/i,
};

export function suggestedAssessors(db: Db, r: Pick<QaRecord, "title" | "details" | "touches" | "department">, type: ChangeType): Partial<Record<Area, Suggested>> {
  const users = listUsers(db);
  const able = (u: User | null | undefined): u is User => !!u && mayWrite(u);
  const best = (list: User[]) => list.filter(able).sort((a, b) => Number(signsIn(b)) - Number(signsIn(a)) || a.id - b.id)[0];
  const touched = sopsTouched(db, r, users);
  const out: Partial<Record<Area, Suggested>> = {};
  const put = (area: Area, person: User | null | undefined, why: string) => { if (!out[area] && able(person)) out[area] = { person, why }; };
  put("pv", best(users.filter((u) => has(u, "qppv"))) ?? best(users.filter((u) => has(u, "qppv_deputy"))), "holds the QPPV role");
  for (const s of touched) put("documents", s.owner, `owns ${s.code}, which the request names`);
  put("documents", best(users.filter((u) => has(u, "document_controller"))), "is of Document Control");
  // Whoever leads the people who work by the SOP it names knows what they would have to learn again.
  for (const s of touched) for (const name of s.departments) put("training", headOf(users, name), `leads ${name}, whose people work by ${s.code}`);
  const names = staffDepartments(db);
  for (const area of Object.keys(OFFICE) as Area[]) for (const name of names.filter((n) => OFFICE[area]!.test(n))) put(area, headOf(users, name), `leads ${name}`);
  put("quality", best(users.filter((u) => has(u, "document_controller"))), "is of Quality");
  put("training", best(users.filter((u) => has(u, "document_controller"))), "runs the training matrix");
  const own = departments(db).find((d) => d.code === r.department)?.name;
  if (own) put("store", ASKED_FOR[type].includes("store") ? headOf(users, own) : null, `leads ${own}, where the change is made`);
  return out;
}

/** What the form says of the SOPs a request names: "STS001 Storage of Products: 12 people of Stores and Sales work by it." */
export const touchedSaid = (s: SopTouched) => `${s.code} ${s.title}: ${s.people ? `${countOf(s.people, "person", "people")} of ${namesOf(s.departments)} work${s.people === 1 ? "s" : ""} by it` : "nobody is in the training matrix for it yet"}`;
export const areaNames = (areas: Area[]) => namesOf(areas.map((a) => AREAS[a]));
