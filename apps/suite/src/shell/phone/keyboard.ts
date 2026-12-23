// AUTHORED-BY Claude Opus 5.6
const KEYBOARD_PX = 150;
const NOT_TYPED = new Set([
  "button",
  "checkbox",
  "color",
  "file",
  "image",
  "radio",
  "range",
  "reset",
  "submit",
]);

function takesTyping(element: Element | null): boolean {
  if (element instanceof HTMLInputElement) return !NOT_TYPED.has(element.type);
  return (
    element instanceof HTMLTextAreaElement ||
    (element instanceof HTMLElement && element.isContentEditable)
  );
}

/**
 * Marks `<html data-phone-keyboard>` while the on-screen keyboard is up, so the tab bar gives its
 * room to what is being typed. No event says so: a field has focus and the page got much shorter.
 */
export function trackKeyboard(): () => void {
  const root = document.documentElement;
  const viewport = window.visualViewport;
  let width = window.innerWidth;
  let tallest = window.innerHeight;
  const update = () => {
    if (window.innerWidth !== width) {
      // Rotation or a split screen: heights at the old width say nothing about this one.
      width = window.innerWidth;
      tallest = 0;
    }
    tallest = Math.max(tallest, window.innerHeight);
    const height = Math.min(viewport?.height ?? window.innerHeight, window.innerHeight);
    const open = takesTyping(document.activeElement) && tallest - height > KEYBOARD_PX;
    root.toggleAttribute("data-phone-keyboard", open);
  };
  const events = ["focusin", "focusout"] as const;
  for (const event of events) document.addEventListener(event, update);
  window.addEventListener("resize", update);
  viewport?.addEventListener("resize", update);
  return () => {
    for (const event of events) document.removeEventListener(event, update);
    window.removeEventListener("resize", update);
    viewport?.removeEventListener("resize", update);
    root.removeAttribute("data-phone-keyboard");
  };
}
