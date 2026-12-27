// AUTHORED-BY Claude Opus 5.6
// Build the suite for the live harness: a production build whose own provider is the live server.
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { PUBLIC_ENV } from "./origins.ts";

const run = (...args) => {
  const { status } = spawnSync(process.execPath, args, {
    cwd: fileURLToPath(new URL("../..", import.meta.url)),
    env: {
      ...process.env,
      ...PUBLIC_ENV,
      SUITE_LIVE_BUILD: "1",
      // As in the package's own build: the default heap is too small for the whole suite.
      NODE_OPTIONS: `--max-old-space-size=6144 ${process.env.NODE_OPTIONS ?? ""}`.trim(),
    },
    stdio: "inherit",
  });
  if (status !== 0) process.exit(status ?? 1);
};
run("node_modules/next/dist/bin/next", "build", "--webpack");
// The script policy that production pages carry.
run("scripts/web-csp.mjs");
