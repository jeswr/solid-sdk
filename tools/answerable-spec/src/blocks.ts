// AUTHORED-BY Claude Opus 5.6
import type { Block } from "./model.ts";

export const opening = (id: string) =>
  `<!-- generated:${id} from docs/specs/agent/formal by tools/answerable-spec. Do not edit here. -->`;
export const closing = (id: string) => `<!-- /generated:${id} -->`;

/**
 * Replace what stands between the markers of one block. The markers stand on their own lines, and
 * may be indented, so that a block inside a list item doesn't end the item.
 */
export function placeBlock(source: string, { file, id, text }: Block): string {
  const open = `${opening(id)}\n`;
  const start = source.indexOf(open);
  const indent = /[ \t]*$/.exec(source.slice(0, Math.max(start, 0)))?.[0] ?? "";
  const end = source.indexOf(`\n${indent}${closing(id)}\n`, start);
  if (start < 0 || end < 0)
    throw new Error(`${file} has no block ${id}: add its two markers, with the same indentation`);
  if (source.indexOf(open, start + 1) >= 0) throw new Error(`${file} has block ${id} twice`);
  return source.slice(0, start + open.length) + text + source.slice(end);
}

/** The ids of the blocks that a Markdown file has markers for. */
export const blockIds = (source: string) =>
  [...source.matchAll(/^[ \t]*<!-- generated:(\S+) /gm)].map((match) => match[1] as string);
