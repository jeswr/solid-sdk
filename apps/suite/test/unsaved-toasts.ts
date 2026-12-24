// AUTHORED-BY Claude Opus 5.6
import { toast } from "@jeswr/suite-ui";
import { vi } from "vitest";
import { ownUnsaved } from "../src/shell/lib/unsaved";

const textOf = (node: unknown): string => {
  if (typeof node === "string") return node;
  return textOf((node as { props: { children: unknown } }).props.children);
};
/** The messages on screen, as text. */
export const messages = () =>
  toast.getToasts().map((entry) => ("title" in entry ? textOf(entry.title) : ""));
type Shown = {
  title?: unknown;
  description?: unknown;
  action?: { label: string; onClick(event: unknown): void };
};
export const shown = (text: string) =>
  (toast.getToasts() as Shown[]).find((entry) => textOf(entry.title).includes(text));
/** Press "Try again" on the message that has this text. */
export function tryAgain(text: string) {
  const event = { preventDefault: vi.fn(), defaultPrevented: true };
  const action = shown(text)?.action;
  if (action?.label !== "Try again") throw new Error(`No "Try again" on "${text}"`);
  action.onClick(event);
  return event;
}
/** Between tests: no messages, and no changes waiting to be tried again. */
export function clearMessages() {
  ownUnsaved(() => undefined)();
  // Dismissing all at once leaves them in sonner's own list.
  for (const { id } of toast.getToasts()) toast.dismiss(id);
}
