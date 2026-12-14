import { listBackups } from "@/lib/backup";
import { dataDir, getDb } from "@/lib/store/db";

/**
 * Open to everyone, and says nothing about any person or record: whether AEGIS and its store answer, which version
 * is running (AEGIS_REVISION, set by scripts/deploy.mjs) and the time of the newest backup. The host checks it before
 * it switches to a new version, so a version whose store does not open never replaces the running one.
 */
export const dynamic = "force-dynamic";

export function GET() {
  let store = "ok";
  try {
    getDb().prepare("SELECT 1").get();
  } catch {
    store = "down";
  }
  let lastBackup: string | null = null;
  try {
    lastBackup = listBackups(dataDir())[0]?.createdAt ?? null;
  } catch {
    lastBackup = null;
  }
  const ok = store === "ok";
  return Response.json(
    { ok, store, revision: process.env.AEGIS_REVISION ?? "unknown", lastBackup },
    { status: ok ? 200 : 503, headers: { "Cache-Control": "no-store" } },
  );
}
