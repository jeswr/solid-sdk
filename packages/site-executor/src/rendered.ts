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

/** Selected elements outside templates, scripts and other markup that a page doesn't show. */
export function renderedElements(selector: string, scope: AnyNode): Element[] {
  return selectElements(selector, scope).filter(
    (el) => !ancestry(el, (at) => NON_RENDERED.has(at.name.toLowerCase())),
  );
}

/** The password controls that a page, or a part of it, shows. */
export const passwordControls = (scope: AnyNode): Element[] =>
  renderedElements("input", scope).filter((el) => isHtmlInputType(el, "password"));
