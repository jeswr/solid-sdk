// AUTHORED-BY Codex GPT-6.1 Sol
import { type RefObject, useLayoutEffect, useRef } from "react";

type Options = {
  onEscape?: () => void;
  initialFocus?: RefObject<HTMLElement | null>;
  returnFocus?: () => HTMLElement | null;
  fallbackFocus?: () => HTMLElement | null;
};
type Dialog = { element: HTMLElement; options: RefObject<Options> };
const dialogs: Dialog[] = [];
const inert = new Set<HTMLElement>();
const active = () => dialogs.at(-1);
const stop = () => document.querySelector<HTMLElement>("[data-dialog-stop]");
const selector =
  'button, a[href], input, select, textarea, summary, [contenteditable]:not([contenteditable="false"]), audio[controls], video[controls], [tabindex]';

/** Remember the signing trigger before React disables or remounts its hold control. */
export function captureFocus() {
  const element = document.activeElement;
  const scope = element?.closest('[role="dialog"]') ?? element?.closest("main");
  const label = element?.getAttribute("aria-label");
  return () => {
    if (element instanceof HTMLElement && element.isConnected) return element;
    return label
      ? ([...(scope?.querySelectorAll<HTMLElement>("[aria-label]") ?? [])].find(
          (candidate) => candidate.getAttribute("aria-label") === label,
        ) ?? null)
      : null;
  };
}

function available(element: HTMLElement): boolean {
  const editable =
    element.isContentEditable &&
    !element.parentElement?.isContentEditable &&
    !element.hasAttribute("tabindex");
  if ((element.tabIndex < 0 && !editable) || element.matches(":disabled")) return false;
  for (let parent: HTMLElement | null = element; parent; parent = parent.parentElement) {
    const style = getComputedStyle(parent);
    if (
      parent.hidden ||
      parent.hasAttribute("inert") ||
      style.display === "none" ||
      style.visibility === "hidden"
    )
      return false;
  }
  return true;
}

function controls(dialog: Dialog): HTMLElement[] {
  const safety = stop();
  return [
    ...dialog.element.querySelectorAll<HTMLElement>(selector),
    ...(safety ? [safety] : []),
  ].filter(available);
}

function focusDialog(dialog: Dialog) {
  const initial = dialog.options.current.initialFocus?.current;
  (initial && available(initial) ? initial : (controls(dialog)[0] ?? dialog.element)).focus();
}

/** Restore a trigger after it is enabled, or the composer if completion removed it. */
export function restoreFocus(target: Element | null, fallback?: HTMLElement | null) {
  const current = active();
  const candidate =
    target instanceof HTMLElement && target.isConnected && available(target) ? target : fallback;
  if (
    candidate instanceof HTMLElement &&
    candidate.isConnected &&
    available(candidate) &&
    (!current || allowed(current, candidate))
  )
    candidate.focus();
  else if (current) focusDialog(current);
}

function allowed(dialog: Dialog, target: EventTarget | null) {
  return target instanceof Node && (dialog.element.contains(target) || stop() === target);
}

/** Inert only branches outside the active dialog and the independent Stop control. */
function isolate() {
  for (const element of inert) element.removeAttribute("inert");
  inert.clear();
  const dialog = active();
  if (!dialog) return;
  const safety = stop();
  const visit = (parent: HTMLElement) => {
    for (const child of parent.children) {
      if (!(child instanceof HTMLElement) || child === dialog.element || child === safety) continue;
      if (child.contains(dialog.element) || (safety && child.contains(safety))) visit(child);
      else if (!child.hasAttribute("inert")) {
        inert.add(child);
        child.setAttribute("inert", "");
      }
    }
  };
  visit(document.body);
}

function keydown(event: KeyboardEvent) {
  const dialog = active();
  if (!dialog) return;
  if (event.key === "Escape") {
    event.preventDefault();
    event.stopPropagation();
    dialog.options.current.onEscape?.();
  } else if (event.key === "Tab") {
    event.preventDefault();
    const items = controls(dialog);
    const index = items.indexOf(document.activeElement as HTMLElement);
    const next = event.shiftKey
      ? index <= 0
        ? items.length - 1
        : index - 1
      : (index + 1) % items.length;
    (items[next] ?? dialog.element).focus();
  }
}

function focusin(event: FocusEvent) {
  const dialog = active();
  if (dialog && !allowed(dialog, event.target)) focusDialog(dialog);
}

export function useDialog<T extends HTMLElement>(options: Options = {}) {
  const ref = useRef<T>(null);
  const latest = useRef(options);
  latest.current = options;
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const previous = document.activeElement;
    const dialog = { element, options: latest };
    dialogs.push(dialog);
    isolate();
    focusDialog(dialog);
    if (dialogs.length === 1) {
      document.addEventListener("keydown", keydown, true);
      document.addEventListener("focusin", focusin, true);
    }
    // React may add controls (or a nested verification prompt) while the sheet is open.
    const observer = new MutationObserver(isolate);
    observer.observe(document.body, { childList: true, subtree: true });
    return () => {
      observer.disconnect();
      dialogs.splice(dialogs.indexOf(dialog), 1);
      isolate();
      if (!dialogs.length) {
        document.removeEventListener("keydown", keydown, true);
        document.removeEventListener("focusin", focusin, true);
      }
      // Wait for React to re-enable the signing controls before restoring focus.
      queueMicrotask(() => {
        restoreFocus(latest.current.returnFocus?.() ?? previous, latest.current.fallbackFocus?.());
      });
    };
  }, []);
  return ref;
}
