// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6.2 Sol
import { startApp } from "./bootstrap.js";

startApp(
  () => new Worker(new URL("./engine/worker/entry.ts", import.meta.url), { type: "module" }),
);
