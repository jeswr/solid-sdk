#!/usr/bin/env node
// AUTHORED-BY Codex GPT-6.2 Sol
import { approvalCli } from "../dist/approve.js";

try {
  await approvalCli(process.argv.slice(2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
