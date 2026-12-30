// AUTHORED-BY Claude Opus 5.6
// The one rule for what a page shows. Inert and script-only markup is never evidence of a
// sign-in form, a message or an item, whichever path reads the page.
import type { AnyNode, Element } from "domhandler";
import { selectElements } from "./dom.js";
import { isHtmlInputType } from "./html-controls.js";

const NON_RENDERED = new Set(["script", "style", "template", "noscript"]);
const isElement = (node: AnyNode | null): node is Element =>
  !!node && "name" in node && "attribs" in node;

/** Whether the node or one of its ancestors passes the test. */
export function ancestry(node: AnyNode, test: (el: Element) => boolean): boolean {
  for (let at: AnyNode | null = node; at; at = at.parent)
    if (isElement(at) && test(at)) return true;
  return false;
}

/** Markup that a page doesn't show: a template, a script, a hidden input or anything `hidden`. */
export const isInert = (node: AnyNode): boolean =>
  isElement(node) &&
  (NON_RENDERED.has(node.name.toLowerCase()) ||
    "hidden" in node.attribs ||
    isHtmlInputType(node, "hidden"));

/** Selected elements outside markup that a page doesn't show. */
export function renderedElements(selector: string, scope: AnyNode): Element[] {
  return selectElements(selector, scope).filter((el) => !ancestry(el, isInert));
}

/** The password controls that a page, or a part of it, shows. */
export const passwordControls = (scope: AnyNode): Element[] =>
  renderedElements("input", scope).filter((el) => isHtmlInputType(el, "password"));

/** The whitespace-collapsed text that a page shows in an element, without inert markup in it. */
export function renderedText(node: AnyNode): string {
  const text = (at: AnyNode): string => {
    if (isInert(at)) return "";
    if ("children" in at) return at.children.map(text).join("");
    return at.type === "text" ? at.data : "";
  };
  return text(node).replace(/\s+/g, " ").trim();
}
