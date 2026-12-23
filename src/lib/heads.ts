import type { User } from "./users.ts";

/**
 * Whoever heads a department: the one active person of it whose line manager is not of it, whether that manager is still here
 * or not, so a head who left never makes heads of their team. Of two such people, the one who manages others there. Nobody
 * when the list still leaves it open: the news of the staff never goes to somebody guessed.
 */
export function headOf(users: User[], department: string): User | null {
  const its = users.filter((u) => u.department?.trim().toLowerCase() === department.toLowerCase());
  const ids = new Set(its.map((u) => u.hr_id.toLowerCase()));
  const working = its.filter((u) => u.status === "active");
  const top = working.filter((u) => !u.manager_hr_id || !ids.has(u.manager_hr_id.toLowerCase()));
  const leads = top.filter((h) => working.some((u) => u.manager_hr_id?.toLowerCase() === h.hr_id.toLowerCase()));
  return top.length === 1 ? top[0] : leads.length === 1 ? leads[0] : null;
}
