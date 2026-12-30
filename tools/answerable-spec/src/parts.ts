// AUTHORED-BY Claude Opus 5.6
import { globSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { Part } from "./model.ts";

/** Every file in `parts/` is a part, so adding one changes no shared list. */
export async function allParts(): Promise<Part[]> {
  const folder = new URL("./parts/", import.meta.url);
  const files = globSync("*.ts", { cwd: fileURLToPath(folder) }).sort();
  return Promise.all(
    files.map(
      async (file) => ((await import(new URL(file, folder).href)) as { default: Part }).default,
    ),
  );
}
