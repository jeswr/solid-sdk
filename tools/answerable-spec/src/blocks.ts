// AUTHORED-BY Claude Opus 5.6
import type { Block } from "./model.ts";

export const opening = (id: string) =>
  `<!-- generated:${id} from docs/specs/agent/formal by tools/answerable-spec. Do not edit here. -->`;
export const closing = (id: string) => `<!-- /generated:${id} -->`;

/** Replace what stands between the markers of one block. The markers stand on their own lines. */
export function placeBlock(source: string, { file, id, text }: Block): string {
  const [open, close] = [`${opening(id)}\n`, `\n${closing(id)}\n`];
  const start = source.indexOf(open);
  const end = source.indexOf(close, start);
  if (start < 0 || end < 0) throw new Error(`${file} has no block ${id}: add its two markers`);
  if (source.indexOf(open, start + 1) >= 0) throw new Error(`${file} has block ${id} twice`);
  return source.slice(0, start + open.length) + text + source.slice(end);
}

/** The ids of the blocks that a Markdown file has markers for. */
export const blockIds = (source: string) =>
  [...source.matchAll(/^<!-- generated:(\S+) /gm)].map((match) => match[1] as string);
