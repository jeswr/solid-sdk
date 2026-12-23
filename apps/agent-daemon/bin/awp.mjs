#!/usr/bin/env node
// biome-ignore-all lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
import { existsSync } from "fs";
import { createInterface } from "readline/promises";
import { fileURLToPath } from "url";

if (!existsSync(fileURLToPath(new URL("../dist/awp.js", import.meta.url)))) {
  process.stderr.write(
    "awp hasn't been built yet. In the solid-sdk folder, run: pnpm --filter @jeswr/app-agent-daemon... build\n",
  );
  process.exit(1);
}
const { runAwp } = await import("../dist/awp.js");
const { terminalPrompter } = await import("../dist/terminal.js");

// Everything the agent writes is for its owner alone.
process.umask(0o077);
// Node's notices for developers (from libraries) mean nothing to the person at the terminal.
process.removeAllListeners("warning");
const controller = new AbortController();
const stop = () => controller.abort();
process.once("SIGINT", stop);
process.once("SIGTERM", stop);
try {
  process.exitCode = await runAwp(
    process.argv.slice(2),
    {
      print: (line) => process.stdout.write(`${line}\n`),
      signal: controller.signal,
      async confirm(prompt) {
        if (!process.stdin.isTTY || !process.stdout.isTTY) return false;
        const terminal = createInterface({ input: process.stdin, output: process.stdout });
        try {
          return /^(y|yes)$/i.test((await terminal.question(`${prompt} [y/N] `)).trim());
        } finally {
          terminal.close();
        }
      },
    },
    { prompts: () => terminalPrompter(controller.signal) },
  );
} finally {
  process.removeListener("SIGINT", stop);
  process.removeListener("SIGTERM", stop);
}
