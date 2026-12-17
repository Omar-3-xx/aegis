import { getRecord, recordHref, type QaRecord } from "@/lib/quality-record";
import type { Db } from "@/lib/store/db";
import { id, text } from "./act";

/** What the form of every CAPA, change, recall and complaint says about the record itself. */
export const recordInput = (form: FormData) => ({
  title: text(form, "title"), details: text(form, "details"), touches: text(form, "touches"), department: text(form, "department"), site: text(form, "site"), ownRef: text(form, "ownRef"), ownerId: id(form, "owner"), issueId: id(form, "issue") || null,
});

/** The screen of a record that was just written, at one of its parts. */
export const hrefOf = (store: Db, record: number, tab = "") => recordHref(getRecord(store, record) as QaRecord, tab);
