// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// Exercise the real launcher and IPC without loading the app or opening a port.
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { runCommand } from "./helpers/run-command.mjs";

it.each([
  "success",
  "server-error",
  "test-error",
])("isolates and cleans up Tasks CSS on %s", (scenario) => {
  const root = mkdtempSync(join(tmpdir(), "tasks-css-check-"));
  try {
    const fixture = join(root, "packages/agent-audit/test");
    mkdirSync(fixture, { recursive: true });
    mkdirSync(join(root, "scripts"));
    copyFileSync(
      new URL("../scripts/test-tasks-css.mjs", import.meta.url),
      join(root, "scripts/test-tasks-css.mjs"),
    );
    writeFileSync(
      join(fixture, "css-process.mjs"),
      `
      // AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
      import { writeFileSync } from "node:fs";
      writeFileSync(process.env.ROOT+"/server", JSON.stringify([process.cwd(), ...process.argv.slice(2)]));
      if (process.env.SCENARIO === "server-error") process.exit(1);
      process.on("SIGTERM", () => process.exit(0));
      process.on("message", () => {});
      process.send({ready: true});
    `,
    );
    writeFileSync(
      join(root, "pnpm"),
      `#!/bin/sh
# AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
echo "$SST_TASKS_CSS_URL $*" > "$ROOT/invocation"
test "$SCENARIO" = success
`,
      { mode: 0o755 },
    );
    const result = runCommand(process.execPath, ["scripts/test-tasks-css.mjs", "result.json"], {
      cwd: root,
      timeout: 10_000,
      env: {
        ...process.env,
        ROOT: root,
        SCENARIO: scenario,
        PATH: root,
        SST_TASKS_CSS_URL: "https://external.invalid/",
      },
    });
    expect(result.status, result.stderr).toBe(scenario === "success" ? 0 : 1);
    const [cwd, config, port] = JSON.parse(readFileSync(join(root, "server"), "utf8"));
    expect(cwd).not.toBe(root);
    expect(existsSync(cwd)).toBe(false);
    expect(config).toBe("@css:config/file-root.json");
    const invocation = join(root, "invocation");
    if (scenario === "server-error") expect(existsSync(invocation)).toBe(false);
    else
      expect(readFileSync(invocation, "utf8").trim()).toBe(
        `http://localhost:${port}/ --filter @jeswr/app-suite exec vitest run --config vitest.css.config.ts --reporter=default --reporter=json --outputFile.json=${root}/result.json`,
      );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
