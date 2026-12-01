#!/usr/bin/env node
// AUTHORED-BY Codex GPT-6.2 Sol
import { adapterCli } from "../dist/cli.js";

try {
  await adapterCli(process.argv.slice(2));
} catch (error) {
  console.error(process.argv.includes("serve") ? "Could not run the gate adapter" : error.message);
  process.exitCode = 1;
}
