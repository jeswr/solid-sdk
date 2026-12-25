// AUTHORED-BY Claude Opus 5.6
/**
 * Two of the engine's keys open windows about the ribbon that this app doesn't show: Ctrl+\ its
 * own list of keys, and Ctrl+Shift+P a search of the ribbon. Ctrl+Shift+L puts a filter over the
 * data. The engine sees every key before the app can, so these are given something to do that does
 * nothing. The app clears formatting with the first of them and aligns left with the last.
 */
import { CommandType, type ICommandService, type IDisposable } from "@univerjs/core";

const NOTHING = "suite.operation.nothing";
const CTRL = 4096;
const SHIFT = 1024;
/** Key codes, as the engine counts them. */
const BACKSLASH = 220;
const P = 80;
const L = 76;

export function freeKeys(
  commands: Pick<ICommandService, "registerCommand">,
  /** Null where nothing is drawn. */
  shortcuts: {
    registerShortcut(shortcut: { id: string; binding: number; priority: number }): IDisposable;
  } | null,
): IDisposable {
  if (!shortcuts) return { dispose() {} };
  const all = [
    commands.registerCommand({ id: NOTHING, type: CommandType.OPERATION, handler: () => true }),
    ...[CTRL | BACKSLASH, CTRL | SHIFT | P, CTRL | SHIFT | L].map((binding) =>
      shortcuts.registerShortcut({ id: NOTHING, binding, priority: 1 }),
    ),
  ];
  return {
    dispose() {
      for (const each of all) each.dispose();
    },
  };
}
