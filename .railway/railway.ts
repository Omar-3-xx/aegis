// The AEGIS project on Railway, written down (14 December 2026). Railway keeps these settings on the service itself;
// a deploy does not read this file, and the build leaves it out (tsconfig, .dockerignore). They were set with the
// Railway command line (docs/operations.md). `railway config plan` needs the `railway` package, which AEGIS does not install.
//
// Never apply it from an old copy: whatever is missing here, an apply DELETES on Railway, the data disk included.
import { defineRailway, project, service, volume } from "railway/iac";

export default defineRailway(() => {
  // The disk that holds every AEGIS record: the store, the files and the backups (docs/operations.md).
  const dataDisk = volume("web-volume-yD9l", {
    region: "europe-west4-drams3a",
    alerts: { usage: { "80": {}, "95": {}, "100": {} } },
  });

  const web = service("web", {
    build: { builder: "DOCKERFILE", dockerfilePath: "Dockerfile" },
    healthcheck: "/api/healthz",
    healthcheckTimeout: 180,
    // One copy only, in Europe: a disk serves one copy, and AEGIS must stay in Europe (NF-01).
    replicas: { "europe-west4-drams3a": 1 },
    deploy: { restartPolicyMaxRetries: 5 },
    volumeMounts: { "/data": { ...dataDisk, backupSchedules: ["DAILY", "WEEKLY"] } },
  });

  return project("aegis", { resources: [web, dataDisk] });
});
