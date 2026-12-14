/**
 * Runs once when the server starts. On the host (AEGIS_NIGHTLY=on) it starts the nightly run's clock.
 * The runtime check wraps the import, so the disk code is never bundled for the edge.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    if (process.env.AEGIS_NIGHTLY === "on") await import("./instrumentation-node");
  }
}
