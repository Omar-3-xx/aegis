"use server";

import { AegisError } from "@/lib/audit";
import { publicMessage } from "@/lib/errors";
import { readIntoFields, type FieldValues } from "@/lib/form-reader";
import { knownNames } from "@/lib/name-match";
import { startReading } from "@/lib/sop-reader";
import { currentUser, db } from "./context";

export type FillState = { ok: true; values: FieldValues; filled: string[]; checks: string[]; file: string; at: number } | { ok: false; message: string; at: number } | null;

/**
 * GEN-07: reads the chosen file into the fields of the form it sits in. Anyone signed in may ask, as anyone signed in
 * may fill the form; the person's own action still decides, when they save, whether they may make that change.
 * Nothing is saved or recorded here. The names of the people AEGIS keeps go to the reader only, to be matched in AEGIS:
 * a list of them is never sent to Claude (Law 151 of 2020).
 */
export async function fillFromFileAction(_: FillState, form: FormData): Promise<FillState> {
  const at = Date.now();
  try {
    const user = await currentUser();
    if (!user) return { ok: false, message: "Your session has ended. Sign in again; what you typed stays on the page.", at };
    const file = form.get("file");
    if (!(file instanceof File) || !file.size) throw new AegisError("Choose the file first.");
    let fields: unknown;
    try {
      fields = JSON.parse(String(form.get("fields") ?? ""));
    } catch {
      throw new AegisError("This form has no fields to fill.");
    }
    const done = startReading(user.id);
    try {
      const only = form.get("only") === "picture" ? "picture" : undefined;
      const read = await readIntoFields(new Uint8Array(await file.arrayBuffer()), file.name.slice(0, 200), fields, knownNames(db()), undefined, only);
      return { ok: true, values: read.values, filled: read.filled, checks: read.checks, file: read.file.file, at };
    } finally {
      done();
    }
  } catch (error) {
    return { ok: false, message: publicMessage(error), at };
  }
}
