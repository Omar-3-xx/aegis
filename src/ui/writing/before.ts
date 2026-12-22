import { EMPTY_SOP_TEXT } from "@/lib/rich";
import type { SopText } from "@/lib/sop-text";

/** What the page kept in this browser before release 1.68.0: the boxes, and the references as they were typed. */
export type KeptBefore = { at: number; text: SopText; refs: string };
export const beforeText = (k: KeptBefore): SopText => ({ ...EMPTY_SOP_TEXT, ...k.text, references: (k.refs ?? "").split("\n").map((r) => r.trim()).filter(Boolean) });
