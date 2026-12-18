import { vi } from "vitest";

/**
 * AC-12: the rules of each module are tested without typing a password at every approval, decision and closure.
 * tests/signature.test.ts takes this away again and proves that every one of those steps refuses to run unless it is
 * signed with the person's own password.
 */
vi.mock("../src/lib/signature.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/lib/signature.ts")>()),
  signature: () => () => {},
}));
