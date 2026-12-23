// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
"use client";
import { useTheme } from "next-themes";
import { useState } from "react";
import { useShellNavigate } from "@/shell/shell-link";
import { isShortcutLayerTarget } from "../lib/shortcuts";
import {
  CommandPalette,
  type PaletteCreateAction,
  type PaletteRecent,
} from "../search/command-palette";
import { paletteCreateActions, usePaletteRecent } from "../search/palette-sources";
import { useOptionalAccounts } from "../session/accounts-context";
import { ShortcutHelpSheet } from "./help-sheet";
import { useShortcut, useShortcutSettings } from "./provider";

const destinations = [
  ["h", "Home", "/home"],
  ["d", "Drive", "/drive"],
  ["o", "Docs", "/docs"],
  ["t", "Tasks", "/tasks"],
  ["c", "Calendar", "/calendar"],
  ["p", "Permissions", "/permissions"],
  ["n", "Notifications", "/notifications"],
  ["s", "Settings", "/settings"],
] as const;
function GoToShortcut({ letter, name, href }: { letter: string; name: string; href: string }) {
  const navigate = useShellNavigate();
  useShortcut({
    id: `global.go.${letter}`,
    keys: `g ${letter}`,
    label: `Go to ${name}`,
    group: "Global",
    run: () => navigate(href),
  });
  return null;
}
export function GlobalShortcuts({
  hasSidebar = true,
  onOpenPalette,
  onOpenApps,
  onOpenHelp,
  createActions,
  recent,
  onSearch,
}: {
  hasSidebar?: boolean;
  onOpenPalette?: () => void;
  onOpenApps?: () => void;
  onOpenHelp?: () => void;
  createActions?: readonly PaletteCreateAction[];
  recent?: readonly PaletteRecent[];
  onSearch?: (query: string) => void;
} = {}) {
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const { resolvedTheme, setTheme } = useTheme();
  const navigate = useShellNavigate();
  const [helpReturn, setHelpReturn] = useState<HTMLElement | null>(null);
  const accounts = useOptionalAccounts();
  const { characterKeys } = useShortcutSettings();
  const accountRecent = usePaletteRecent(paletteOpen && !recent, accounts?.active?.id);
  const toggleTheme = () => setTheme(resolvedTheme === "dark" ? "light" : "dark");
  // Shell actions: the theme toggle (Shift+D) and a switch to each other signed-in account.
  const actions: PaletteCreateAction[] = [
    {
      id: "theme",
      label: resolvedTheme === "dark" ? "Switch to light theme" : "Switch to dark theme",
      run: toggleTheme,
      ...(characterKeys ? { keys: "Shift+D" } : {}),
    },
    ...(accounts?.accounts ?? [])
      .filter((account) => account.id !== accounts?.active?.id)
      .map((account) => ({
        id: `account.${account.id}`,
        label: `Switch to ${account.name}`,
        run: () => accounts?.switchTo(account.id),
      })),
  ];
  const openHelp = (returnTo: HTMLElement | null = null) => {
    setHelpReturn(returnTo);
    if (onOpenHelp) onOpenHelp();
    else setHelpOpen(true);
  };
  useShortcut({
    id: "global.search",
    when: () => !isShortcutLayerTarget(document.activeElement),
    keys: "/",
    label: "Focus global search",
    group: "Global",
    run: () => {
      const target = document.querySelector<HTMLElement>("[data-global-search]");
      if (target?.tagName === "BUTTON") target.click();
      else target?.focus();
    },
  });
  useShortcut({
    id: "global.help",
    keys: "?",
    label: "Keyboard shortcuts",
    group: "Global",
    run: () => openHelp(),
  });
  useShortcut({
    id: "global.theme",
    keys: "Shift+D",
    label: "Toggle dark mode",
    group: "Global",
    run: toggleTheme,
  });
  useShortcut({
    id: "global.palette",
    keys: "Cmd/Ctrl+K",
    label: "Command palette",
    group: "Global",
    run: () => (onOpenPalette ? onOpenPalette() : setPaletteOpen((value) => !value)),
  });
  return (
    <>
      {destinations.map(([letter, name, href]) => (
        <GoToShortcut key={letter} letter={letter} name={name} href={href} />
      ))}
      {!onOpenHelp && (
        <ShortcutHelpSheet
          open={helpOpen}
          onOpenChange={setHelpOpen}
          returnFocusTo={helpReturn}
          hasSidebar={hasSidebar}
        />
      )}
      {!onOpenPalette && (
        <CommandPalette
          open={paletteOpen}
          onOpenChange={setPaletteOpen}
          // The palette (Cmd/Ctrl+K) stays reachable when single keys are off, so the
          // help sheet and its switch can always be reopened (WCAG 2.1.4).
          onOpenHelp={openHelp}
          {...(onOpenApps ? { onOpenApps } : {})}
          createActions={createActions ?? paletteCreateActions((href) => navigate(href))}
          actions={actions}
          recent={recent ?? accountRecent}
          onSearch={onSearch ?? ((query) => navigate(`/search?q=${encodeURIComponent(query)}`))}
        />
      )}
    </>
  );
}
