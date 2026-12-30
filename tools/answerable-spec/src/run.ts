// AUTHORED-BY Claude Opus 5.6
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { blockIds, placeBlock } from "./blocks.ts";
import { openContext, ROOT } from "./context.ts";
import type { Context, Finding, Part } from "./model.ts";
import { SPECS } from "./names.ts";

export interface Report {
  findings: Finding[];
  notes: string[];
  /** Files whose text is not what the RDF gives, with the text that it gives. */
  drift: Map<string, string>;
}

/** Run the parts on one state of the repository and compare what they give with it. */
export async function inspect(parts: readonly Part[], context: Context): Promise<Report> {
  const findings: Finding[] = [];
  const notes: string[] = [];
  const wanted = new Map<string, string>();
  const placed = new Set<string>();
  const owned: string[] = [];
  for (const part of parts) {
    const result = await part.run(context);
    findings.push(...(result.findings ?? []));
    notes.push(...(result.notes ?? []).map((note) => `${part.name}: ${note}`));
    owned.push(...(result.owns ?? []));
    for (const { file, text } of result.files ?? []) {
      if (wanted.has(file)) findings.push({ where: file, what: `also written by ${part.name}` });
      wanted.set(file, text);
    }
    for (const block of result.blocks ?? []) {
      placed.add(`${block.file}#${block.id}`);
      try {
        const before = wanted.get(block.file) ?? context.read(block.file);
        wanted.set(block.file, placeBlock(before, block));
      } catch (error) {
        findings.push({ where: block.file, what: (error as Error).message });
      }
    }
  }
  for (const folder of owned)
    for (const file of context.list(`${folder}/**/*.*`))
      if (!wanted.has(file)) findings.push({ where: file, what: "no longer generated: remove it" });
  // Only a run of every part can tell that nothing fills a block.
  if (parts.length > 1)
    for (const file of context.list(`${SPECS}/*.md`))
      for (const id of blockIds(context.read(file)))
        if (!placed.has(`${file}#${id}`))
          findings.push({ where: file, what: `nothing generates block ${id}` });
  const drift = new Map(
    [...wanted].filter(([file, text]) => !context.exists(file) || context.read(file) !== text),
  );
  return { findings, notes, drift };
}

/** Write until nothing changes, because one part can read what another one writes. */
export async function write(parts: readonly Part[], root = ROOT): Promise<Report> {
  const written = new Map<string, string>();
  for (let round = 0; round < 4; round++) {
    const report = await inspect(parts, openContext(root));
    if (report.drift.size === 0) return { ...report, drift: written };
    for (const [file, text] of report.drift) {
      mkdirSync(dirname(join(root, file)), { recursive: true });
      writeFileSync(join(root, file), text);
      written.set(file, text);
    }
  }
  throw new Error("The generated files keep changing: two parts undo each other's work");
}
