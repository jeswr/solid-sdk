// AUTHORED-BY GPT 6.2 Sol (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.5
import { z } from "zod";
import { isDeepStrictEqual, packageText } from "../platform/index.js";
import { DEFAULT_MAX_EXPANDED_BYTES } from "../trace/records.js";
import type { OutlineEntry } from "../trace/types.js";
import { strictJson } from "../wire/strict-json.js";
import { outlineSchema } from "./schema.js";

const outlineDocument = z.object({ entries: outlineSchema });

export function outlineDifference(
  expected: readonly OutlineEntry[],
  actual: readonly OutlineEntry[],
) {
  for (let index = 0; index < Math.max(expected.length, actual.length); index++) {
    if (!isDeepStrictEqual(expected[index], actual[index]))
      return { index, expected: expected[index], actual: actual[index] };
  }
  return undefined;
}

export function assertOutline(
  label: string,
  expected: readonly OutlineEntry[] | undefined,
  actual: readonly OutlineEntry[],
) {
  if (!expected?.length) throw new Error(`${label}: missing or empty expected outline`);
  const diff = outlineDifference(expected, actual);
  if (diff) throw new Error(`${label}: outline differs at ${diff.index}: ${JSON.stringify(diff)}`);
}

export function readExpectedOutline(
  scenario: string,
  path: string,
  configuration: string,
  read = packageText,
): OutlineEntry[] | undefined {
  for (const id of [scenario, path, configuration])
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id)) throw new Error(`Invalid outline id: ${id}`);
  const stem = path === "main" ? scenario : `${scenario}--${path}`;
  const file = `outlines/${stem}--${configuration}.json`;
  let contents: string;
  try {
    contents = read(file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
  const parsed = strictJson(contents, DEFAULT_MAX_EXPANDED_BYTES);
  if (Array.isArray(parsed)) return outlineSchema.parse(parsed);
  return outlineDocument.parse(parsed).entries;
}
