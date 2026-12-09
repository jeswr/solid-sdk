// AUTHORED-BY Claude Opus 5.5
import type { PointerEvent } from "react";

/**
 * Wrap a PeoplePicker in an element with this as its `onPointerDownCapture` so that "Add
 * person" receives its click. Without it the press blurs the picker's field, which removes
 * its suggestions and recentres the dialog between pointerdown and pointerup; at phone width
 * that moves the button off target and the click is lost.
 */
export function keepPickerFocus(event: PointerEvent<Element>): void {
  if (event.target instanceof Element && event.target.closest(".su-picker-input button"))
    event.preventDefault();
}
