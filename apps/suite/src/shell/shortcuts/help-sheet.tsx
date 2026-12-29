// AUTHORED-BY Codex GPT-6.1-Sol
"use client";
import { useT } from "@jeswr/suite-i18n/react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  Input,
  Kbd,
  Label,
} from "@jeswr/suite-ui";
import { useId, useRef, useState } from "react";
import { type RegisteredShortcut, useRegisteredShortcuts, useShortcutSettings } from "./provider";

const frameShortcuts: RegisteredShortcut[] = [
  { id: "frame.sidebar", keys: "[", label: "Toggle sidebar", group: "Global" },
  { id: "frame.details", keys: "]", label: "Toggle details pane", group: "Global" },
];
const scopeOf = (row: RegisteredShortcut) =>
  row.scope ?? (row.group === "Global" ? "global" : "app");
/**
 * A global row whose keys an app or editor binding also claims never fires while that binding
 * is registered (Chat's `/`), so the sheet lists only the binding that wins (#620 F8).
 */
export function visibleShortcuts(shortcuts: readonly RegisteredShortcut[]) {
  return shortcuts.filter(
    (row) =>
      scopeOf(row) !== "global" ||
      !shortcuts.some((other) => other.keys === row.keys && scopeOf(other) !== "global"),
  );
}
export function ShortcutsTable({ hasSidebar = true }: { hasSidebar?: boolean } = {}) {
  const t = useT();
  const shortcuts = visibleShortcuts(useRegisteredShortcuts());
  const [query, setQuery] = useState("");
  const id = useId();
  const rows = [
    ...shortcuts,
    ...frameShortcuts.filter(
      (row) =>
        (hasSidebar || row.id !== "frame.sidebar") &&
        !shortcuts.some((shortcut) => shortcut.keys === row.keys),
    ),
  ].filter((row) =>
    `${row.label} ${row.keys} ${row.group}`.toLowerCase().includes(query.toLowerCase()),
  );
  const groups = [...new Set(rows.map((row) => row.group))];
  return (
    <div className="grid gap-4">
      <Label htmlFor={id}>{t("shortcuts.find")}</Label>
      <Input id={id} value={query} onChange={(event) => setQuery(event.target.value)} />
      {groups.map((group) => (
        <table key={group} className="w-full text-left text-sm">
          <caption className="py-2 text-left font-semibold">{group}</caption>
          <thead className="sr-only">
            <tr>
              <th scope="col">{t("shortcuts.action")}</th>
              <th scope="col">{t("shortcuts.keys")}</th>
            </tr>
          </thead>
          <tbody>
            {rows
              .filter((row) => row.group === group)
              .map((row) => (
                <tr key={row.id}>
                  <th scope="row" className="py-2 font-normal">
                    {row.label}
                  </th>
                  <td className="py-2 text-right">
                    <Kbd>{row.keys}</Kbd>
                  </td>
                </tr>
              ))}
          </tbody>
        </table>
      ))}
      {!rows.length && <p role="status">{t("shortcuts.empty")}</p>}
    </div>
  );
}
/** WCAG 2.1.4 character key shortcuts: a persistent way to turn them off. */
export function CharacterKeysToggle() {
  const t = useT();
  const { characterKeys, setCharacterKeys } = useShortcutSettings();
  return (
    <label className="flex items-center gap-2 text-sm">
      <input
        type="checkbox"
        checked={characterKeys}
        onChange={(event) => setCharacterKeys(event.target.checked)}
      />
      {t("shortcuts.characterKeys")}
    </label>
  );
}
export function ShortcutHelpSheet({
  open,
  onOpenChange,
  returnFocusTo,
  hasSidebar = true,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /**
   * Where focus goes on close when the sheet was opened from a surface that is itself
   * closing (the command palette): its input is gone by then, so it can't be the target.
   */
  returnFocusTo?: HTMLElement | null;
  hasSidebar?: boolean;
}) {
  const t = useT();
  const returnFocus = useRef<HTMLElement | null>(null);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="max-h-[85dvh] overflow-auto"
        onOpenAutoFocus={() => {
          returnFocus.current = returnFocusTo ?? (document.activeElement as HTMLElement);
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          const target = returnFocus.current;
          (target?.isConnected ? target : document.getElementById("main-content"))?.focus();
        }}
      >
        <DialogTitle>{t("shortcuts.title")}</DialogTitle>
        <DialogDescription>{t("shortcuts.description")}</DialogDescription>
        <CharacterKeysToggle />
        <ShortcutsTable hasSidebar={hasSidebar} />
      </DialogContent>
    </Dialog>
  );
}
