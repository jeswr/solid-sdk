// AUTHORED-BY Codex GPT-6.2 Sol (Errand real erl-counter)
import { copyFileSync, mkdirSync } from "node:fs";

const output = new URL("../dist/generated/", import.meta.url);
mkdirSync(output, { recursive: true });
for (const name of ["model.js", "model.d.ts"]) {
  copyFileSync(new URL(`../src/generated/${name}`, import.meta.url), new URL(name, output));
}
