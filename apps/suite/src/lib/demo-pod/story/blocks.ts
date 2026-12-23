// AUTHORED-BY Claude Opus 5.6
import type { ChipRef } from "@jeswr/suite-sdk/chips/core";
import { Doc, encodeStateAsUpdate, XmlElement, XmlText } from "yjs";
import { escapeHtml } from "@/apps/notes/lib/ui/capture";

/** Part of a line: plain text, bold text, or a link to something else in the pod. */
export type Inline = string | { readonly bold: string } | ChipRef;
export type Line = readonly Inline[];
/** The small set of blocks the story's notes and documents are written in. */
export type Block =
  | { readonly heading: string; readonly level: 1 | 2 | 3 }
  | { readonly text: Line }
  | { readonly bullets: readonly Line[] }
  | { readonly tasks: readonly (readonly [done: boolean, line: Line])[] };

export const heading = (text: string, level: 1 | 2 | 3 = 2): Block => ({ heading: text, level });
export const text = (...line: Inline[]): Block => ({ text: line });
export const bullets = (...lines: Line[]): Block => ({ bullets: lines });
export const tasks = (...items: (readonly [boolean, Line])[]): Block => ({ tasks: items });

const inlineHtml = (line: Line) =>
  line
    .map((part) => {
      if (typeof part === "string") return escapeHtml(part);
      if ("bold" in part) return `<strong>${escapeHtml(part.bold)}</strong>`;
      const label = escapeHtml(part.label);
      return `<a data-chip="" data-chip-kind="${part.kind}" data-chip-label="${label}" href="${escapeHtml(part.iri)}">${label}</a>`;
    })
    .join("");

/** The HTML body that Notes stores, and that Docs stores as its readable snapshot. */
export function blocksToHtml(blocks: readonly Block[]): string {
  return blocks
    .map((block) => {
      if ("heading" in block)
        return `<h${block.level}>${escapeHtml(block.heading)}</h${block.level}>`;
      if ("text" in block) return `<p>${inlineHtml(block.text)}</p>`;
      if ("bullets" in block)
        return `<ul>${block.bullets.map((line) => `<li><p>${inlineHtml(line)}</p></li>`).join("")}</ul>`;
      return `<ul data-type="taskList">${block.tasks
        .map(
          ([done, line]) =>
            `<li data-type="taskItem" data-checked="${done}"><label><input type="checkbox"${done ? ' checked="checked"' : ""}><span></span></label><div><p>${inlineHtml(line)}</p></div></li>`,
        )
        .join("")}</ul>`;
    })
    .join("");
}

type Attributes = Record<string, string | number | boolean>;
function element(name: string, attributes: Attributes = {}, children: (XmlElement | XmlText)[] = []) {
  const node = new XmlElement<Attributes>(name);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  if (children.length) node.insert(0, children);
  return node as XmlElement;
}
function inlineNodes(line: Line): (XmlElement | XmlText)[] {
  const nodes: (XmlElement | XmlText)[] = [];
  let run: XmlText | undefined;
  let length = 0;
  for (const part of line) {
    if (typeof part !== "string" && !("bold" in part)) {
      nodes.push(element("chip", { iri: part.iri, kind: part.kind, label: part.label }));
      run = undefined;
      continue;
    }
    if (!run) {
      run = new XmlText();
      length = 0;
      nodes.push(run);
    }
    const value = typeof part === "string" ? part : part.bold;
    run.insert(length, value, typeof part === "string" ? {} : { bold: {} });
    length += value.length;
  }
  return nodes;
}
const paragraph = (line: Line) => element("paragraph", {}, inlineNodes(line));

/**
 * The editing log that Docs opens a writable document from: the same blocks as a Yjs update,
 * in the editor's own node names.
 */
export function blocksToUpdate(blocks: readonly Block[], instanceId: string): Uint8Array {
  const doc = new Doc();
  doc.getMap("document").set("instanceId", instanceId);
  doc.getXmlFragment("prosemirror").insert(
    0,
    blocks.map((block) => {
      if ("heading" in block) {
        return element("heading", { level: block.level }, inlineNodes([block.heading]));
      }
      if ("text" in block) return paragraph(block.text);
      if ("bullets" in block)
        return element(
          "bulletList",
          {},
          block.bullets.map((line) => element("listItem", {}, [paragraph(line)])),
        );
      return element(
        "taskList",
        {},
        block.tasks.map(([checked, line]) => element("taskItem", { checked }, [paragraph(line)])),
      );
    }),
  );
  const update = encodeStateAsUpdate(doc);
  doc.destroy();
  return update;
}
export function wordCount(blocks: readonly Block[]): number {
  const lines = blocks.flatMap((block): Line[] => {
    if ("heading" in block) return [[block.heading]];
    if ("text" in block) return [block.text];
    if ("bullets" in block) return [...block.bullets];
    return block.tasks.map(([, line]) => line);
  });
  return lines
    .map((line) =>
      line
        .map((part) =>
          typeof part === "string" ? part : "bold" in part ? part.bold : part.label,
        )
        .join(""),
    )
    .join(" ")
    .split(/\s+/)
    .filter(Boolean).length;
}
