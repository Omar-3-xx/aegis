import { AegisError } from "./audit.ts";

/**
 * NF-05: a person sees a plain sentence. An AegisError is a refusal written for people; anything else is an
 * internal failure, written to the server log and never shown in detail.
 */
export function publicMessage(error: unknown): string {
  if (error instanceof AegisError) return error.message;
  const text = error instanceof Error ? error.message : "";
  if (/AEGIS|never|cannot|not allowed|locked/i.test(text) && /^[A-Z][^\n]{8,160}[.]$/.test(text)) return text; // a database trigger's own sentence
  console.error("AEGIS internal error:", error);
  return "Something went wrong and nothing was changed. Please try again, or tell a System Administrator.";
}
