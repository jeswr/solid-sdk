// AUTHORED-BY Claude Opus 5.6
// Build the suite for the live harness: a production build whose own provider is the live server.
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { PUBLIC_ENV } from "./origins.ts";

const { status } = spawnSync(
  process.execPath,
  ["node_modules/next/dist/bin/next", "build", "--webpack"],
  {
    cwd: fileURLToPath(new URL("../..", import.meta.url)),
    env: { ...process.env, ...PUBLIC_ENV, SUITE_LIVE_BUILD: "1" },
    stdio: "inherit",
  },
);
process.exit(status ?? 1);
