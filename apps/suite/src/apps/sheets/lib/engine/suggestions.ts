// AUTHORED-BY Claude Opus 5.6
/** The functions that the engine suggests while a formula is typed, commonest first. */
import { CommandType, type ICommandService, type IDisposable, type Injector } from "@univerjs/core";
import { IEditorService, type IShortcutService } from "@univerjs/preset-sheets-core";

/** The functions most formulas use, most used first. */
const COMMON = (
  "SUM AVERAGE COUNT COUNTA IF MAX MIN VLOOKUP XLOOKUP IFERROR SUMIF SUMIFS COUNTIF COUNTIFS " +
  "AVERAGEIF ROUND TODAY DATE FILTER SORT UNIQUE INDEX MATCH CONCATENATE TEXT LEFT RIGHT AND OR"
).split(" ");

interface Suggestion {
  name: string;
}
/** The engine's list of functions that start with, or hold, what somebody has typed. */
export interface FunctionSearch<T extends Suggestion = Suggestion> {
  getSearchListByNameFirstLetter(text: string): T[];
  getSearchListByName(text: string): T[];
}

/** It lists them by the alphabet, so that "=su" and Tab wrote SUBTOTAL. */
export function commonFirst<T extends Suggestion>(search: FunctionSearch<T>): void {
  for (const method of ["getSearchListByNameFirstLetter", "getSearchListByName"] as const) {
    const find = search[method].bind(search);
    search[method] = (text) => {
      const typed = text.trim().toUpperCase();
      const rank = ({ name }: T) => {
        if (name.toUpperCase() === typed) return -1;
        const at = COMMON.indexOf(name);
        return at < 0 ? COMMON.length : at;
      };
      return find(text).sort((a, b) => rank(a) - rank(b));
    };
  }
}

/** The engine waits this long after a key before it looks for functions, and then has to draw them. */
const LOOKING_MS = 350;
const TAB = 9;
const ESCAPE = 27;
/** The list's own keys, as the command that they run. */
const LIST = "formula-embedding-editor.search_function";
const FINISH = "suite.operation.finish-function";
const TYPED = "doc.mutation.rich-text-editing";

/** What a formula becomes when its half-typed function is finished, and where the caret goes. */
export function finished(
  text: string,
  caret: number,
  search: FunctionSearch & { hasDefinedNameDescription(name: string): boolean },
): { text: string; caret: number } | undefined {
  const before = text.slice(0, caret);
  const after = text.slice(caret);
  const word = /[a-z][\w.]*$/i.exec(before)?.[0];
  if (!before.startsWith("=") || !word || /^[\w.!:]/.test(after)) return undefined;
  const start = caret - word.length;
  if (
    // Part of a sheet's name, a range or some text.
    /[\w.!:'$#\]]$/.test(before.slice(0, start)) ||
    /["']/.test(before.replace(/"[^"]*"|'[^']*'/g, "")) ||
    // Something that is whole already.
    /^([a-z]{1,3}\d+|true|false)$/i.test(word) ||
    search.hasDefinedNameDescription(word)
  )
    return undefined;
  const name = search.getSearchListByNameFirstLetter(word)[0]?.name;
  if (!name) return undefined;
  const open = after.startsWith("(") ? "" : "(";
  return {
    text: `${text.slice(0, start)}${name}${open}${after}`,
    caret: start + name.length + 1,
  };
}

/**
 * Tab takes the first suggestion. Somebody who types fast presses it before the engine shows any,
 * and was left with "=su" and #NAME?, or with what fitted the letters before the last ones.
 */
export function finishByTab({
  commands,
  shortcuts,
  injector,
  search,
}: {
  commands: Pick<ICommandService, "registerCommand" | "onCommandExecuted">;
  /** Null where nothing is drawn. */
  shortcuts: Pick<IShortcutService, "registerShortcut"> | null;
  /** Knows which one has the caret, in a cell or the formula bar. */
  injector: Pick<Injector, "get">;
  search: Parameters<typeof finished>[2];
}): IDisposable {
  if (!shortcuts) return { dispose() {} };
  let typed = 0;
  /** Escape closed the list, and nothing was typed since. */
  let refused = false;
  const next = () => {
    if (refused) return undefined;
    const now = injector.get(IEditorService).getFocusEditor();
    const [range, ...more] = now?.getSelectionRanges() ?? [];
    if (!now || !range?.collapsed || more.length > 0) return undefined;
    const text = now.getDocumentData().body?.dataStream.replace(/\r\n$/, "") ?? "";
    const done = finished(text, range.startOffset, search);
    return done && { ...done, editor: now };
  };
  const all = [
    commands.onCommandExecuted(({ id, params }) => {
      if (id === TYPED) {
        typed = Date.now();
        refused = false;
      } else if (id.includes(LIST) && (params as { keyCode: number }).keyCode === ESCAPE)
        refused = true;
    }),
    commands.registerCommand({
      id: FINISH,
      type: CommandType.OPERATION,
      handler: () => {
        const done = next();
        const at = done && { startOffset: done.caret, endOffset: done.caret, collapsed: true };
        if (at) done.editor.replaceText(done.text, [at]);
        return !!done;
      },
    }),
    // The engine's own list takes the key at 1000: ours goes first only while that list is behind.
    ...(
      [
        [1001, () => Date.now() - typed < LOOKING_MS && !!next()],
        [999, () => !!next()],
      ] as const
    ).map(([priority, preconditions]) =>
      shortcuts.registerShortcut({ id: FINISH, binding: TAB, priority, preconditions }),
    ),
  ];
  return {
    dispose() {
      for (const each of all) each.dispose();
    },
  };
}
