import { appendFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";
import type { Reporter } from "vitest/reporters";

// Only while the protections are proven (scripts/breaks/run.mjs): a test that ran out of time is written down by name,
// so that one that was only slow is never taken for one that failed.
const outOfTime = process.env.AEGIS_OUT_OF_TIME;
const namesTheLate: Reporter = {
  onTestCaseResult(test) {
    if (outOfTime && test.result().errors?.some((e) => /timed out in \d+ms/.test(e.message))) appendFileSync(outOfTime, test.fullName + "\n");
  },
};

export default defineConfig({
  // The screens import with @/, as tsconfig.json maps it, so a test can run a page (tests/screens.test.ts).
  resolve: { alias: [{ find: /^@\//, replacement: fileURLToPath(new URL("./src/", import.meta.url)) }] },
  test: {
    include: ["tests/**/*.test.ts"],
    setupFiles: ["tests/setup.ts"],
    environment: "node",
    pool: "forks",
    poolOptions: { forks: { singleFork: true } },
    testTimeout: 20_000,
    ...(outOfTime && { testTimeout: 120_000, hookTimeout: 120_000, reporters: ["default", namesTheLate] }),
  },
});
