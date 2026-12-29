// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
"use client";
import { useTheme } from "next-themes";
import { useState } from "react";
import { useShellNavigate } from "@/shell/shell-link";
import { mayLeave } from "../lib/leave-warning";
import { isShortcutLayerTarget } from "../lib/shortcuts";
import {
  CommandPalette,
  type PaletteCreateAction,
  type PaletteRecent,
} from "../search/command-palette";
import { paletteCreateActions, usePaletteRecent } from "../search/palette-sources";
import { useOptionalAccounts } from "../session/accounts-context";
import { useOptionalPreferences } from "../settings/preferences";
import { ShortcutHelpSheet } from "./help-sheet";
import { useShortcut, useShortcutSettings } from "./provider";

const searchBox = () => document.querySelector<HTMLElement>("[data-global-search]");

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
  const preferences = useOptionalPreferences();
  const toggleTheme = () => {
    const next = resolvedTheme === "dark" ? "light" : "dark";
    // The saved choice decides the theme (AppearanceEffect), so a theme set beside it is undone.
    if (preferences?.ready) preferences.update("theme", next);
    else setTheme(next);
  };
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
        run: () => {
          if (mayLeave()) accounts?.switchTo(account.id);
        },
      })),
  ];
  const openHelp = (returnTo: HTMLElement | null = null) => {
    setHelpReturn(returnTo);
    if (onOpenHelp) onOpenHelp();
    else setHelpOpen(true);
  };
  useShortcut({
    id: "global.search",
    when: () => {
      if (isShortcutLayerTarget(document.activeElement)) return false;
      // Behind an open form or dialog the page is hidden, even when focus is on nothing.
      const box = searchBox();
      return !box?.closest('[aria-hidden="true"], [inert]');
    },
    keys: "/",
    label: "Focus global search",
    group: "Global",
    run: () => {
      const target = searchBox();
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
