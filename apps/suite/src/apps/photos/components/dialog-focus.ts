// AUTHORED-BY Codex GPT-6
"use client";
import { type RefObject, useRef } from "react";

/**
 * Controlled dialogs have no Radix trigger to restore focus to. `returnTo` names the control for a
 * dialog that opens after a wait, when the menu it was chosen from has already gone.
 */
export function useDialogFocus(returnTo?: RefObject<HTMLElement | null>) {
  const opener = useRef<HTMLElement | null>(null);
  return {
    onOpenAutoFocus: () => {
      if (returnTo?.current) {
        opener.current = returnTo.current;
        return;
      }
      const active = document.activeElement;
      // A menu item is gone once its menu closes, so focus goes back to the menu's button.
      const button = active?.closest('[role="menu"]')?.getAttribute("aria-labelledby");
      const node = button ? document.getElementById(button) : active;
      opener.current = node instanceof HTMLElement ? node : null;
    },
    onCloseAutoFocus: (event: Event) => {
      event.preventDefault();
      if (opener.current?.isConnected && !opener.current.matches(":disabled"))
        opener.current.focus();
      else {
        const heading = document.querySelector<HTMLElement>(".pho-page h1");
        heading?.setAttribute("tabindex", "-1");
        heading?.focus();
      }
    },
  };
}
