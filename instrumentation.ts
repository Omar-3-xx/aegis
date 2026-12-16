/**
 * Runs once when the server starts, never during a build. It records the release (CM-03), and on the host
 * (AEGIS_NIGHTLY=on) starts the nightly run's clock. The runtime check wraps the import, so the disk code is never
 * bundled for the edge.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    (await import("./src/server/start.ts")).prepareOnStart();
    if (process.env.AEGIS_NIGHTLY === "on") await import("./instrumentation-node");
  }
}
