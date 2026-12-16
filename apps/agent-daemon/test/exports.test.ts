// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Claude Opus 5.5 (Brief 60-80d)
// AUTHORED-BY Claude Opus 5.5 (Brief 60-80f)

import * as entry0 from "@jeswr/app-agent-daemon";
import * as entry1 from "@jeswr/app-agent-daemon/testing";
// biome-ignore lint/style/useNodejsImportProtocol: agent imports allow only bare package names or relative paths
import { existsSync, readFileSync } from "fs";
// biome-ignore lint/style/useNodejsImportProtocol: agent imports allow only bare package names or relative paths
import { fileURLToPath } from "url";
import { expect, it } from "vitest";

const manifest = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
const modules: Record<string, object> = {
  ".": entry0,
  "./testing": entry1,
};
const entries = Object.entries(manifest.exports) as [string, { types: string; default: string }][];

it("declares the root and testing entry points on Node >=24", () => {
  expect(Object.keys(modules)).toEqual(Object.keys(manifest.exports));
  expect(manifest.exports).toHaveProperty(".");
  expect(manifest.exports).toHaveProperty("./testing");
  expect(manifest.type).toBe("module");
  expect(manifest.engines.node).toBe(">=24");
});

it.each(entries)("resolves implemented %s exports", (subpath, target) => {
  expect(existsSync(fileURLToPath(new URL(`../${target.types}`, import.meta.url)))).toBe(true);
  const entry = new URL(`../${target.default}`, import.meta.url);
  const specifier = manifest.name + (subpath === "." ? "" : subpath.slice(1));
  expect(import.meta.resolve(specifier)).toBe(entry.href);
  expect(Object.keys(modules[subpath] as object).sort()).toEqual(
    subpath === "."
      ? [
          "HEARTBEAT_MS",
          "MAX_REMEMBER_FACT_LENGTH",
          "POLL_MS",
          "PodWorkspace",
          "RememberNotQueuedError",
          "TaskRecorder",
          "addTrustRegister",
          "addTrustRoot",
          "blockParty",
          "composeDaemon",
          "configureCli",
          "configureCloud",
          "createCarriageReplies",
          "createCliHost",
          "createConnectorsJob",
          "createDaemon",
          "createDaemonOutboxProjector",
          "createGateReceiver",
          "createInboundGate",
          "createLocalState",
          "createProcessLease",
          "createRememberApprovals",
          "createRememberCommand",
          "createRuntimeMemory",
          "guardRememberQueue",
          "initGate",
          "installLaunchd",
          "launchdPlist",
          "openGate",
          "pendingVaultTokenSource",
          "pinPeer",
          "pollInterval",
          "removeTrustRegister",
          "removeTrustRoot",
          "runCli",
          "runCloud",
          "runConfiguredCli",
          "runConfiguredCloud",
          "scrubLog",
          "summarizeGateDecision",
          "unblockParty",
        ]
      : ["createMemoryPod", "createMemoryState", "createTestGate", "createTestMemory"],
  );
});

const legacyComposition = (options: entry0.DaemonOptions): entry0.DaemonOptions => ({
  ...options,
  proposerContext: {
    ...options.proposerContext,
    // @ts-expect-error Only the daemon supplies the gateway's memoryRecall tool.
    memoryRecall: async () => [],
  },
});
void legacyComposition;
