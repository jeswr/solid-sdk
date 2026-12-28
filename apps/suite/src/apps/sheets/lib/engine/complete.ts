// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
import { CommandType, type ICommandService } from "@univerjs/core";
import {
  getFormulaReplaceResult,
  getFormulaSequenceNodeIndex,
  IDescriptionService,
  IEditorService,
  IShortcutService,
  KeyCode,
  LexerTreeBuilder,
  ReplaceTextRunsCommand,
  searchFormulaFunctions,
  sequenceNodeType,
} from "@univerjs/preset-sheets-core";
import type { Univer } from "@univerjs/presets";

const COMPLETE = "sheet.operation.sht-complete-function";
/** The engine's list of suggestions, and the command that its keys give, by the editor's id. */
const LIST = '[data-u-comp="sheets-formula-editor"] li';
const LIST_KEY = "sheet.formula-embedding-editor.search_function.";
const WRITES = /^doc\.command\.(insert-text|ime-input|delete-left|inner-paste)$/;
/** Longer than drawing a list takes, and less than the 300 ms that the engine waits to do so. */
const LATE = 100;

/** The highlighted suggestion, where the list on the screen is the one for these words. */
function chosen(names: readonly string[]): number {
  const items = [...document.querySelectorAll(LIST)];
  const shown = items.map((item) => item.firstElementChild?.textContent);
  if (shown.length !== names.length || shown.some((name, i) => name !== names[i])) return 0;
  return Math.max(
    0,
    items.findIndex((item) => item.classList.contains("univer-bg-gray-200")),
  );
}

/**
 * Tab and Enter take the suggested function. The engine suggests one 300 ms after the last letter,
 * and puts the cursor behind it 30 ms after the key, so whoever typed "=su", Tab and a cell in one
 * go, or had a slow computer, got "=su" or a broken formula in the cell. Here the key looks the
 * function up and writes it before the next key or press can arrive.
 */
export function completeFunctions(
  injector: ReturnType<Univer["__getInjector"]>,
  commands: ICommandService,
): { dispose(): void } {
  const editors = injector.get(IEditorService);
  const shortcuts = injector.get(IShortcutService);
  const lexer = injector.get(LexerTreeBuilder);
  const descriptions = injector.get(IDescriptionService);
  /** The editor that was typed in, until its suggestions are used or closed. */
  let typedIn: string | undefined;
  let closing = false;
  let late: ReturnType<typeof setTimeout> | undefined;

  const suggestion = () => {
    const editor = editors.getFocusEditor();
    if (!editor || editor.getEditorId() !== typedIn) return undefined;
    const text = editor.getDocumentData().body?.dataStream.replace(/\r\n$/, "") ?? "";
    const caret = editor.getSelectionRanges();
    const at = caret[0]?.collapsed && caret.length === 1 ? caret[0].startOffset : 0;
    if (!text.startsWith("=") || at < 2) return undefined;
    const nodes = lexer.sequenceNodesBuilder(text.slice(1)) ?? [];
    const index = getFormulaSequenceNodeIndex(nodes, at - 1);
    const node = nodes[index];
    if (!node || typeof node === "string" || node.nodeType !== sequenceNodeType.FUNCTION)
      return undefined;
    const found = searchFormulaFunctions(descriptions, node.token);
    const item = found[chosen(found.map(({ name }) => name))];
    const result = item && getFormulaReplaceResult(nodes, index, item.name, item.functionType);
    return result && { editor, text: `=${result.text}`, at: at - result.offset };
  };
  const closeList = (id: string) => {
    const command = `${LIST_KEY}${id}`;
    if (!commands.hasCommand(command)) return;
    closing = true;
    commands.syncExecuteCommand(command, { keyCode: KeyCode.ESC });
    closing = false;
  };

  const parts = [
    commands.onCommandExecuted(({ id, params }) => {
      // Backspace can act on the focused editor without naming it.
      if (WRITES.test(id))
        typedIn =
          (params as { unitId?: string } | undefined)?.unitId ??
          editors.getFocusEditor()?.getEditorId();
      // Whoever closed the list with Escape wants the formula as it is.
      else if (id.startsWith(LIST_KEY) && !closing)
        if ((params as { keyCode?: number } | undefined)?.keyCode === KeyCode.ESC)
          typedIn = undefined;
    }),
    commands.registerCommand({
      id: COMPLETE,
      type: CommandType.OPERATION,
      handler: () => {
        const take = suggestion();
        if (!take) return false;
        const { editor, text, at } = take;
        const id = editor.getEditorId();
        typedIn = undefined;
        closeList(id);
        clearTimeout(late);
        late = setTimeout(() => closeList(id), LATE);
        const caret = [{ startOffset: at, endOffset: at, collapsed: true }];
        commands.syncExecuteCommand(ReplaceTextRunsCommand.id, {
          unitId: id,
          body: { dataStream: text, textRuns: [{ st: 0, ed: text.length, ts: { fs: 11 } }] },
          textRanges: caret,
        });
        editor.setSelectionRanges(caret);
        return true;
      },
    }),
    ...[KeyCode.TAB, KeyCode.ENTER].map((binding) =>
      shortcuts.registerShortcut({
        id: COMPLETE,
        binding,
        // Before the list's own keys, which have 1000.
        priority: 1001,
        preconditions: () => suggestion() !== undefined,
      }),
    ),
  ];
  return {
    dispose() {
      clearTimeout(late);
      for (const part of parts) part.dispose();
    },
  };
}
