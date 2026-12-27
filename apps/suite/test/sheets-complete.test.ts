// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
import "./drive-ui-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

const engine = await vi.hoisted(async () => {
  const { createRequire } = await import("node:module");
  const require = createRequire(import.meta.url);
  const fromPreset = createRequire(require.resolve("@univerjs/preset-sheets-core"));
  return {
    formula: fromPreset(
      "@univerjs/engine-formula",
    ) as typeof import("@univerjs/preset-sheets-core"),
  };
});
// The real reader of formulas; the editor, the keys and the commands are the test's.
vi.mock("@univerjs/preset-sheets-core", () => ({
  getFormulaReplaceResult: engine.formula.getFormulaReplaceResult,
  getFormulaSequenceNodeIndex: engine.formula.getFormulaSequenceNodeIndex,
  searchFormulaFunctions: engine.formula.searchFormulaFunctions,
  sequenceNodeType: engine.formula.sequenceNodeType,
  LexerTreeBuilder: "lexer",
  IDescriptionService: "functions",
  IEditorService: "editors",
  IShortcutService: "shortcuts",
  KeyCode: { TAB: 9, ENTER: 13, ESC: 27 },
  ReplaceTextRunsCommand: { id: "replace" },
}));

import { completeFunctions } from "../src/apps/sheets/lib/engine/complete";

type Listener = (command: { id: string; params?: object }) => void;
const LIST = "sheet.formula-embedding-editor.search_function.cell";

function setUp(functions = ["SUM", "SUMIF", "SUBTOTAL"]) {
  let text = "";
  let caret = [{ startOffset: 0, endOffset: 0, collapsed: true }];
  let focused = true;
  let filled = true;
  const listeners = new Set<Listener>();
  const handlers = new Map<string, () => boolean>();
  const keys: { id: string; binding: number; priority: number; preconditions: () => boolean }[] =
    [];
  const closed = vi.fn();
  let listed = false;
  const editor = {
    getEditorId: () => "cell",
    getDocumentData: () => (filled ? { body: { dataStream: `${text}\r\n` } } : {}),
    getSelectionRanges: () => caret,
    setSelectionRanges: (ranges: typeof caret) => {
      caret = ranges;
    },
  };
  const tell: Listener = (command) => {
    for (const listener of listeners) listener(command);
  };
  const commands = {
    onCommandExecuted: (listener: Listener) => {
      listeners.add(listener);
      return { dispose: () => listeners.delete(listener) };
    },
    registerCommand: ({ id, handler }: { id: string; handler: () => boolean }) => {
      handlers.set(id, handler);
      return { dispose: () => handlers.delete(id) };
    },
    hasCommand: (id: string) => listed && id === LIST,
    syncExecuteCommand: (id: string, params: { body?: { dataStream: string } }) => {
      if (id === "replace") text = params.body?.dataStream ?? "";
      else {
        closed(id, params);
        listed = false;
      }
      tell({ id, params });
    },
  };
  const parts: Record<string, unknown> = {
    editors: { getFocusEditor: () => (focused ? editor : undefined) },
    shortcuts: {
      registerShortcut: (key: (typeof keys)[number]) => {
        keys.push(key);
        return { dispose: () => keys.splice(keys.indexOf(key), 1) };
      },
    },
    lexer: new engine.formula.LexerTreeBuilder(),
    functions: {
      getSearchListByNameFirstLetter: (word: string) =>
        functions
          .filter((name) => name.startsWith(word.toUpperCase()))
          .map((name) => ({ name, desc: "", functionType: 0 })),
    },
  };
  const completion = completeFunctions(
    { get: (token: string) => parts[token] } as never,
    commands as never,
  );
  return {
    completion,
    closed,
    keys,
    handlers,
    tell,
    write(next: string, at = next.length, id = "doc.command.insert-text") {
      text = next;
      caret = [{ startOffset: at, endOffset: at, collapsed: true }];
      tell({ id, params: { unitId: "cell" } });
    },
    select: (startOffset: number, endOffset: number) => {
      caret = [{ startOffset, endOffset, collapsed: false }];
    },
    empty: () => {
      filled = false;
    },
    blur: () => {
      focused = false;
    },
    /** The engine draws its list, a while after the last letter. */
    list(names: string[], active = 0) {
      listed = true;
      document.body.innerHTML = `<ul data-u-comp="sheets-formula-editor">${names
        .map(
          (name, i) =>
            `<li class="${i === active ? "univer-bg-gray-200" : ""}"><span><span>${name.slice(0, 1)}</span><span>${name.slice(1)}</span></span><span>What it does</span></li>`,
        )
        .join("")}</ul>`;
    },
    /** Whether the key was taken, or left to the engine to finish the cell. */
    press(key: number) {
      const shortcut = keys.find(({ binding }) => binding === key);
      return Boolean(shortcut?.preconditions() && handlers.get(shortcut.id)?.());
    },
    now: () => [text, caret[0]?.startOffset],
  };
}

describe("taking a suggested function", () => {
  beforeEach(() => document.body.replaceChildren());

  // The engine suggests 300 ms after the last letter: before that, Tab left "=su" in the cell.
  it.each([9, 13])("works before the list is drawn (key %i)", (key) => {
    const sheet = setUp();
    sheet.write("=su");
    expect(sheet.press(key)).toBe(true);
    // The cursor is behind the bracket at once, for what is typed or pressed next.
    expect(sheet.now()).toEqual(["=SUM(", 5]);
    // The next Enter finishes the formula.
    expect(sheet.press(13)).toBe(false);
  });

  it("keeps what is around the word, and a bracket that is there", () => {
    const sheet = setUp();
    sheet.write("=1+su+A1", 5);
    sheet.press(9);
    expect(sheet.now()).toEqual(["=1+SUM(+A1", 7]);
    sheet.write("=su(A1)", 3, "doc.command.delete-left");
    sheet.press(9);
    expect(sheet.now()).toEqual(["=SUM(A1)", 4]);
  });

  it("uses the focused editor when Backspace gives no editor ID", () => {
    const sheet = setUp();
    sheet.write("=su", 3, "doc.command.other");
    sheet.tell({ id: "doc.command.delete-left" });
    sheet.tell({ id: LIST });
    expect(sheet.press(9)).toBe(true);
    expect(sheet.now()).toEqual(["=SUM(", 5]);
    sheet.blur();
    sheet.tell({ id: "doc.command.delete-left" });
    expect(sheet.press(9)).toBe(false);
  });

  it("takes the one that is highlighted, unless the list is still that of fewer letters", () => {
    const sheet = setUp();
    sheet.write("=su");
    sheet.list(["SUM", "SUMIF", "SUBTOTAL"], 1);
    sheet.press(9);
    expect(sheet.now()[0]).toBe("=SUMIF(");
    sheet.write("=su");
    sheet.list(["SUM", "SUMIF", "SUBTOTAL"], -1);
    sheet.press(9);
    expect(sheet.now()[0]).toBe("=SUM(");
    sheet.write("=sub");
    sheet.list(["SUM", "SUMIF", "SUBTOTAL"], 1);
    sheet.press(9);
    expect(sheet.now()[0]).toBe("=SUBTOTAL(");
    sheet.write("=su");
    sheet.list(["SIN", "SUMIF", "SUBTOTAL"], 1);
    sheet.press(9);
    expect(sheet.now()[0]).toBe("=SUM(");
  });

  it("closes the list, also one that was about to be drawn", () => {
    vi.useFakeTimers();
    try {
      const sheet = setUp();
      sheet.write("=su");
      sheet.press(9);
      expect(sheet.closed).not.toHaveBeenCalled();
      sheet.list(["SUM", "SUMIF", "SUBTOTAL"]);
      sheet.write("=SUM(su");
      vi.advanceTimersByTime(100);
      expect(sheet.closed).toHaveBeenCalledExactlyOnceWith(LIST, { keyCode: 27 });
      // Closing it is not the person's own Escape.
      expect(sheet.press(9)).toBe(true);
      sheet.completion.dispose();
      sheet.list(["SUM"]);
      vi.advanceTimersByTime(1000);
      expect(sheet.closed).toHaveBeenCalledOnce();
      expect([sheet.keys.length, sheet.handlers.size]).toEqual([0, 0]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("leaves the keys alone when there is nothing to take", () => {
    const sheet = setUp();
    const taken = () => sheet.press(9);
    for (const [text, at] of [
      ["su", 2],
      ["=", 1],
      ["=su", 1],
      ["=A1", 3],
      ["=nothing", 8],
      ["=SUM(", 5],
      ['="su"', 5],
      ["=(", 2],
      ["=)su", 4],
      ["=,", 2],
      ["=''", 3],
    ] as const) {
      sheet.write(text, at);
      expect([text, taken()]).toEqual([text, false]);
    }
    // A formula that was opened, but not typed in.
    sheet.write("=SUM(A1)", 4, "doc.command.other");
    sheet.tell({ id: LIST, params: { keyCode: 27 } });
    expect(taken()).toBe(false);
    sheet.write("=su");
    sheet.tell({ id: LIST, params: { keyCode: 40 } });
    sheet.select(1, 3);
    expect(taken()).toBe(false);
    // The person closed the list with Escape.
    sheet.write("=su");
    sheet.tell({ id: LIST, params: { keyCode: 27 } });
    expect(taken()).toBe(false);
    sheet.write("=su");
    sheet.empty();
    expect(taken()).toBe(false);
    sheet.blur();
    expect(taken()).toBe(false);
    expect([...sheet.handlers.values()][0]?.()).toBe(false);
  });
});
