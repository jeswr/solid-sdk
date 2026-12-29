// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
"use client";
import { useEffect } from "react";
import { useAppShell } from "@/shell/app-frame";
import { characterShortcutsEnabled } from "@/shell/lib/shortcut-settings";
import { isShortcutLayerTarget } from "@/shell/lib/shortcuts";
import { useChat } from "../state/chat-context";

const conversations = 'nav[aria-label="Conversations"]';

/** "]" for the details pane where no shell offers it. */
export function ChatShortcuts() {
  const { details, setDetails } = useChat();
  const inShell = useAppShell();
  useEffect(() => {
    if (inShell) return;
    const shortcut = (event: KeyboardEvent) => {
      if (
        event.key !== "]" ||
        event.defaultPrevented ||
        event.isComposing ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        isShortcutLayerTarget(event.target, conversations) ||
        !characterShortcutsEnabled()
      )
        return;
      event.preventDefault();
      setDetails(!details);
    };
    addEventListener("keydown", shortcut);
    return () => removeEventListener("keydown", shortcut);
  }, [inShell, details, setDetails]);
  return null;
}
