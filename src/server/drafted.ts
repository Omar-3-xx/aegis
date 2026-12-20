import { readerModel } from "@/lib/sop-reader";

/**
 * GEN-10: the model that drafted a box of this form, when the person saved words Claude drafted in it (the form then
 * carries the box's name in "drafted", from ClaudeDraft in src/ui/claude-draft.tsx); null when they wrote it themselves.
 */
export function draftedWith(form: FormData, name: string): string | null {
  return form.getAll("drafted").includes(name) ? readerModel() : null;
}
