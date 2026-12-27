// AUTHORED-BY GPT-6.3 Astra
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
    (element instanceof HTMLElement && element.isContentEditable === true)
  );
}

/** PhoneChrome already tracks the keyboard in the native app. */
export function trackWebKeyboard() {
  if (
    process.env.NEXT_PUBLIC_SUITE_TARGET !== "native" &&
    (navigator.maxTouchPoints > 0 || window.matchMedia?.("(pointer: coarse)").matches)
  )
    return trackKeyboard();
}

/**
 * Marks `<html data-phone-keyboard>` while the on-screen keyboard is up, so the tab bar gives its
 * room to what is being typed. No event says so: a field has focus and the page got much shorter.
 * `--keyboard-inset` is how much of the page's bottom the keyboard covers: browsers lay it over
 * the page, while the phone app makes the page shorter and so has none.
 */
export function trackKeyboard(): () => void {
  const root = document.documentElement;
  const viewport = window.visualViewport;
  let width = window.innerWidth;
  let tallest = window.innerHeight;
  const update = () => {
    if (window.innerWidth !== width) {
      // Heights at the old width say nothing about this one. Turned while typing, the page is
      // already short; its full height is about what its width was.
      tallest = root.hasAttribute("data-phone-keyboard") ? width : 0;
      width = window.innerWidth;
    }
    tallest = Math.max(tallest, window.innerHeight);
    const height = Math.min(viewport?.height ?? window.innerHeight, window.innerHeight);
    // A tap blurs the field before the button gets its click. Keep the form
    // still until the overlay actually moves, including when the page pans.
    const overlay = window.innerHeight - height > KEYBOARD_PX;
    const open =
      (viewport?.scale ?? 1) <= 1.01 &&
      ((takesTyping(document.activeElement) && tallest - height > KEYBOARD_PX) ||
        (overlay && root.hasAttribute("data-phone-keyboard")));
    root.toggleAttribute("data-phone-keyboard", open);
    const offset = open ? Math.max(0, Math.round(viewport?.offsetTop ?? 0)) : 0;
    const covered = open ? window.innerHeight - height - offset : 0;
    root.style.setProperty("--keyboard-offset", `${offset}px`);
    root.style.setProperty("--keyboard-inset", `${Math.max(0, Math.round(covered))}px`);
  };
  const events = ["focusin", "focusout"] as const;
  for (const event of events) document.addEventListener(event, update);
  window.addEventListener("resize", update);
  viewport?.addEventListener("resize", update);
  viewport?.addEventListener("scroll", update);
  return () => {
    for (const event of events) document.removeEventListener(event, update);
    window.removeEventListener("resize", update);
    viewport?.removeEventListener("resize", update);
    viewport?.removeEventListener("scroll", update);
    root.removeAttribute("data-phone-keyboard");
    root.style.removeProperty("--keyboard-inset");
    root.style.removeProperty("--keyboard-offset");
  };
}
