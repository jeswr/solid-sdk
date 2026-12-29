// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// The Tasks integration needs a writable file-root, separate from the shell's
// account-based CSS. Reuse the pinned loopback-only CSS process and its ready IPC.
import { execFileSync, fork } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const port = "34815";
const report = resolve(process.argv[2]);
const fixture = new URL("../packages/agent-audit/test/css-process.mjs", import.meta.url);
// CSS 7.2 resolves rootFilePath relative to its own working directory.
const cwd = mkdtempSync(join(tmpdir(), "suite-tasks-css-"));
let server;
try {
  server = fork(fixture, ["@css:config/file-root.json", port], { cwd, execArgv: [] });
  const [message] = await Promise.race([
    once(server, "message", { signal: AbortSignal.timeout(120_000) }),
    once(server, "exit").then(() => {
      throw new Error("Tasks CSS exited before becoming ready");
    }),
  ]);
  if (!message?.ready) throw new Error("Missing Tasks CSS readiness signal");
  execFileSync(
    "pnpm",
    [
      "--filter",
      "@jeswr/app-suite",
      "exec",
      "vitest",
      "run",
      "--config",
      "vitest.css.config.ts",
      "--reporter=default",
      "--reporter=json",
      `--outputFile.json=${report}`,
    ],
    {
      stdio: "inherit",
      env: { ...process.env, SST_TASKS_CSS_URL: `http://localhost:${port}/` },
    },
  );
} finally {
  if (server?.pid && server.exitCode === null && !server.signalCode) {
    const exited = once(server, "exit");
    server.kill();
    const timeout = setTimeout(() => server.kill("SIGKILL"), 10_000);
    await exited;
    clearTimeout(timeout);
  }
  rmSync(cwd, { recursive: true, force: true });
}
