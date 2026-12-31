// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
"use client";
import { useSyncExternalStore } from "react";

const QUERY = "(max-width: 767px)";
const subscribe = (changed: () => void) => {
  const media = matchMedia(QUERY);
  media.addEventListener("change", changed);
  return () => media.removeEventListener("change", changed);
};
/** Phone widths, where the shell shows its tab bar and Tasks folds its controls into one menu. */
export const usePhone = () =>
  useSyncExternalStore(
    subscribe,
    () => matchMedia(QUERY).matches,
    () => false,
  );

/** A browser can reveal just the caret when the keyboard comes up. For short forms
 * in the side sheets, keep the buttons immediately below the field in view too. */
export function showPhoneForm(form: HTMLFormElement | null) {
  const sheet = form?.closest(".suite-sheet, .ish-details-sheet");
  if (!form || !sheet || typeof ResizeObserver === "undefined") return;
  const reveal = () => {
    if (
      form.contains(document.activeElement) &&
      document.documentElement.hasAttribute("data-phone-keyboard")
    )
      form.scrollIntoView({ block: "nearest", inline: "nearest" });
  };
  const observer = new ResizeObserver(reveal);
  observer.observe(sheet);
  observer.observe(form);
  form.addEventListener("focusin", reveal);
  return () => {
    observer.disconnect();
    form.removeEventListener("focusin", reveal);
  };
}
