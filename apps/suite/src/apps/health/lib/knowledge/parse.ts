// AUTHORED-BY Claude Opus 5.5
import { type HealthGraphView, importHealthExport, projectHealthFacts } from "@jeswr/pkg-health";
import { MAX_KNOWLEDGE_FACTS, MAX_KNOWLEDGE_FILE_BYTES } from "./view-model";

/** What a parse of a local knowledge graph export returns. Every field is structured-clone safe. */
export type KnowledgeParseResult =
  | {
      ok: true;
      view: HealthGraphView;
      skipped: { count: number; reasons: Record<string, number> };
    }
  | { ok: false; reason: "too-large" | "too-many" | "failed" };
/** The message the worker receives: the file itself, so its text never crosses the UI thread. */
export type KnowledgeParseRequest = { file: Blob; owner: string };

/**
 * Reads, parses and projects one export. It runs in the parse worker; the UI thread runs it only
 * where no Worker exists (tests, very old browsers). It never throws, and a refusal holds no
 * value from the file.
 */
export async function parseKnowledgeFile({
  file,
  owner,
}: KnowledgeParseRequest): Promise<KnowledgeParseResult> {
  // Checked again here, so a caller that skips its own check still never reads a larger file.
  if (file.size > MAX_KNOWLEDGE_FILE_BYTES) return { ok: false, reason: "too-large" };
  try {
    const imported = await importHealthExport(await file.text(), { owner });
    const view = projectHealthFacts(imported.value, { owner });
    if (view.facts.length > MAX_KNOWLEDGE_FACTS) return { ok: false, reason: "too-many" };
    return { ok: true, view, skipped: imported.skipped };
  } catch {
    return { ok: false, reason: "failed" };
  }
}
