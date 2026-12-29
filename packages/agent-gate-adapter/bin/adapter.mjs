#!/usr/bin/env node
// AUTHORED-BY Codex GPT-6.2 Sol
import { UnsupportedHostAgreementVersion } from "@jeswr/agent-reference/runtime/agent";
import { adapterCli } from "../dist/cli.js";

try {
  await adapterCli(process.argv.slice(2));
} catch (error) {
  console.error(
    process.argv.includes("serve") && !(error instanceof UnsupportedHostAgreementVersion)
      ? "Could not run the gate adapter"
      : error.message,
  );
  process.exitCode = 1;
}
