// AUTHORED-BY Claude Opus 5.5
// Opt-in live-server suite (bead sst-8xm.1): start the workspace's pinned CSS 7.2 fixture
// in memory on a free loopback port, run vitest.css.config.ts against it, then stop it.
// Usage: pnpm run test:css [vitest args...]
import { fork, spawnSync } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import { fileURLToPath } from "node:url";

const fixture = fileURLToPath(
  new URL("../../../packages/agent-audit/test/css-process.mjs", import.meta.url),
);
const appDir = fileURLToPath(new URL("..", import.meta.url));

async function freePort() {
  const server = createServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address();
  server.close();
  await once(server, "close");
  return port;
}

const port = String(process.env.ISSUES_CSS_PORT ?? (await freePort()));
let server;
let status = 1;
try {
  server = fork(fixture, ["@css:config/default.json", port], { execArgv: [], stdio: "inherit" });
  const [message] = await Promise.race([
    once(server, "message", { signal: AbortSignal.timeout(120_000) }),
    once(server, "exit").then(() => {
      throw new Error("Local CSS exited before becoming ready");
    }),
  ]);
  if (!message?.ready) throw new Error("Missing local CSS readiness signal");
  const run = spawnSync(
    "pnpm",
    ["exec", "vitest", "run", "--config", "vitest.css.config.ts", ...process.argv.slice(2)],
    {
      cwd: appDir,
      stdio: "inherit",
      env: { ...process.env, ISSUES_CSS_URL: `http://localhost:${port}/` },
    },
  );
  status = run.status ?? 1;
} finally {
  if (server?.pid && server.exitCode === null && !server.signalCode) {
    const exited = once(server, "exit");
    server.kill();
    const timeout = setTimeout(() => server.kill("SIGKILL"), 10_000);
    await exited;
    clearTimeout(timeout);
  }
}
process.exit(status);
