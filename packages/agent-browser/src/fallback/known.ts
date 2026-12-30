// AUTHORED-BY Claude Opus 5.6
import type { Operation } from "@jeswr/site-model";

/** Decodes what can be decoded, and leaves the rest as it was sent. */
export const decoded = (text: string) =>
  text.replace(/(?:%[\da-f]{2})+/gi, (run) => {
    try {
      return decodeURIComponent(run);
    } catch {
      return run;
    }
  });
export const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Whether a request can be one of this operation: what its template leaves open may be anything. */
export function canBeOperation(operation: Operation, method: string, href: string): boolean {
  if (operation.request.method.toUpperCase() !== method.toUpperCase()) return false;
  const url = new URL(href);
  // Expressions hold no "?" of their own once they are out of the way.
  const template = operation.request.urlTemplate
    .replace(/\{[?&#][^}]*\}/g, "")
    .replace(/\{\/[^}]*\}/g, "\0\0")
    .replace(/\{\+[^}]*\}/g, "\0\0")
    .replace(/\{[^}]*\}/g, "\0");
  let known: URL;
  try {
    known = new URL(template.replaceAll("\0", "~sab~"), url.origin);
  } catch {
    return true; // Nothing tells them apart.
  }
  if (known.origin !== url.origin) return false;
  const pattern = (text: string, one: string) =>
    new RegExp(
      `^${escaped(decoded(text)).replaceAll("~sab~~sab~", ".*").replaceAll("~sab~", one)}$`,
      "s",
    );
  const path = (text: string) => text.replace(/\/+$/, "") || "/";
  if (!pattern(path(known.pathname), "[^/]*").test(decoded(path(url.pathname)))) return false;
  // A name that the template leaves open rules nothing out.
  const fixed = [...known.searchParams].filter(([name]) => !name.includes("~sab~"));
  return fixed.every(([name, value]) =>
    url.searchParams.getAll(name).some((sent) => pattern(value, ".*").test(sent)),
  );
}

/** The writes of the model that a request can be. */
export const knownWrites = (
  operations: readonly Operation[],
  method: string,
  href: string,
): Operation[] =>
  operations.filter((op) => op.effect !== "read" && canBeOperation(op, method, href));
