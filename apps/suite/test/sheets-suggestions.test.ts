// AUTHORED-BY Claude Opus 5.6
import "./drive-ui-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { easeLists } from "../src/apps/sheets/lib/engine/lists";
import { commonFirst, finishByTab, finished } from "../src/apps/sheets/lib/engine/suggestions";

beforeEach(() => document.body.replaceChildren());

describe("suggested functions", () => {
  // "=su" and Tab used to write SUBTOTAL.
  it("suggests the functions people use most first, and the exact name before them", () => {
    const names = ["SUBTOTAL", "SUM", "SUMIF", "SUMSQ"].map((name) => ({ name }));
    const all = (_typed: string) => [...names];
    const search = { getSearchListByNameFirstLetter: all, getSearchListByName: all };
    commonFirst(search);
    const found = (text: string) => search.getSearchListByName(text);
    expect(found("su").map(({ name }) => name)).toEqual(["SUM", "SUMIF", "SUBTOTAL", "SUMSQ"]);
    expect(found(" sumsq ")[0]?.name).toBe("SUMSQ");
    expect(search.getSearchListByNameFirstLetter("s")[0]?.name).toBe("SUM");
  });
});

describe("Tab in a formula", () => {
  const names = ["SUM", "SUMIF", "SUBTOTAL", "COUNT", "TRUE", "TODAY"];
  const search = {
    getSearchListByName: () => [],
    getSearchListByNameFirstLetter: (text: string) =>
      names.filter((name) => name.startsWith(text.toUpperCase())).map((name) => ({ name })),
    hasDefinedNameDescription: (name: string) => name === "costs",
  };
  const tabbed = (text: string) => {
    const caret = text.indexOf("|");
    const done = finished(text.replace("|", ""), caret, search);
    return done && `${done.text.slice(0, done.caret)}|${done.text.slice(done.caret)}`;
  };

  it.each([
    ["=su|", "=SUM(|"],
    ["=A1+cou|", "=A1+COUNT(|"],
    ["=SUM(A1,sumi|)", "=SUM(A1,SUMIF(|)"],
    // A bracket that is there already is not written again.
    ["=su|(A1)", "=SUM(|A1)"],
    ['=IF(A1="x",tod|', '=IF(A1="x",TODAY(|'],
    [`=IF(A1="it's",su|`, `=IF(A1="it's",SUM(|`],
    ["='My sheet'!A1+su|", "='My sheet'!A1+SUM(|"],
  ])("finishes %s", (typed, done) => expect(tabbed(typed)).toBe(done));

  it.each([
    "su|",
    "=|",
    "=A1|",
    "=s|um",
    "=zz|",
    "=true|",
    "=costs|",
    '="su|',
    "=Sheet1!su|",
    "=A1:su|",
    "=1su|",
    // Half a sheet's name used to become ='My SUM(.
    "='My su|",
  ])("leaves %s to move on", (typed) => expect(tabbed(typed)).toBeUndefined());

  it("goes before the engine's list only while that is behind, and after it otherwise", () => {
    vi.useFakeTimers();
    try {
      type Shortcut = { priority: number; preconditions: () => boolean };
      const registered: Shortcut[] = [];
      let executed: (command: { id: string; params?: object }) => void = () => {};
      let handler: () => boolean = () => false;
      const dispose = vi.fn();
      const editor = {
        getEditorId: () => "cell",
        getDocumentData: vi.fn((): object => ({ body: { dataStream: "=su\r\n" } })),
        getSelectionRanges: vi.fn(() => [{ startOffset: 3, collapsed: true }]),
        replaceText: vi.fn(),
      };
      const focused = vi.fn((): typeof editor | null => editor);
      const tab = finishByTab({
        commands: {
          onCommandExecuted: (listener: typeof executed) => {
            executed = listener;
            return { dispose };
          },
          registerCommand: (command: { handler: typeof handler }) => {
            handler = command.handler;
            return { dispose };
          },
        } as never,
        shortcuts: {
          registerShortcut: (shortcut: Shortcut) => {
            registered.push(shortcut);
            return { dispose };
          },
        } as never,
        injector: { get: () => ({ getFocusEditor: focused }) } as never,
        search,
      });
      const [first, last] = registered as [Shortcut, Shortcut];
      expect([first.priority > 1000, last.priority < 1000]).toEqual([true, true]);
      expect([first.preconditions(), last.preconditions()]).toEqual([false, true]);
      executed({ id: "sheet.command.scroll-view" });
      expect(first.preconditions()).toBe(false);
      executed({ id: "doc.mutation.rich-text-editing" });
      expect(first.preconditions()).toBe(true);
      vi.advanceTimersByTime(400);
      expect(first.preconditions()).toBe(false);
      // Escape puts the suggestions away, and Tab then moves on until more is typed.
      const list = "sheet.formula-embedding-editor.search_function.cell";
      executed({ id: list, params: { keyCode: 40 } });
      expect(last.preconditions()).toBe(true);
      executed({ id: list, params: { keyCode: 27 } });
      expect(last.preconditions()).toBe(false);
      executed({ id: "doc.mutation.rich-text-editing" });
      expect(last.preconditions()).toBe(true);
      executed({ id: list, params: { keyCode: 27 } });
      expect(first.preconditions()).toBe(false);
      executed({ id: "doc.mutation.rich-text-editing" });
      expect(handler()).toBe(true);
      expect(editor.replaceText).toHaveBeenCalledWith("=SUM(", [
        { startOffset: 5, endOffset: 5, collapsed: true },
      ]);
      editor.getSelectionRanges.mockReturnValue([{ startOffset: 1, collapsed: false }]);
      expect(handler()).toBe(false);
      editor.getSelectionRanges.mockReturnValue([{ startOffset: 0, collapsed: true }]);
      editor.getDocumentData.mockReturnValue({});
      expect(handler()).toBe(false);
      focused.mockReturnValue(null);
      expect(last.preconditions()).toBe(false);
      tab.dispose();
      expect(dispose).toHaveBeenCalledTimes(4);
    } finally {
      vi.useRealTimers();
    }
  });

  it("does nothing where nothing is drawn", () => {
    const commands = { onCommandExecuted: vi.fn(), registerCommand: vi.fn() };
    finishByTab({ commands, shortcuts: null, injector: {} as never, search }).dispose();
    expect(commands.registerCommand).not.toHaveBeenCalled();
  });
});

describe("the drop-down list panel", () => {
  function panel() {
    const container = document.createElement("div");
    container.innerHTML =
      '<div data-u-comp="sidebar"><div><input value="one"><input type="radio"><a>Add</a></div></div><a>Elsewhere</a>';
    document.body.append(container);
    const add = container.querySelector("a") as HTMLElement;
    // The engine draws the new option a moment later.
    const option = () => setTimeout(() => add.before(document.createElement("input")), 2);
    add.addEventListener("click", option);
    return { container, add, eased: easeLists(container) };
  }
  const enter = (target: Element, init: KeyboardEventInit = {}) => {
    const event = new KeyboardEvent("keydown", {
      key: "Enter",
      bubbles: true,
      cancelable: true,
      ...init,
    });
    target.dispatchEvent(event);
    return event.defaultPrevented;
  };
  const drawn = () => new Promise((resolve) => setTimeout(resolve, 20));

  // The words for a new option used to go into the spreadsheet.
  it("puts the keyboard in the option it adds", async () => {
    const { container, add, eased } = panel();
    expect([add.getAttribute("role"), add.tabIndex]).toEqual(["button", 0]);
    add.click();
    await drawn();
    const [, added] = container.querySelectorAll("input:not([type=radio])");
    expect(document.activeElement).toBe(added);
    // Enter goes to the next option, and asks for another one after the last.
    expect(enter(container.querySelector("input") as Element)).toBe(true);
    expect(document.activeElement).toBe(added);
    expect(enter(added as Element)).toBe(true);
    await drawn();
    expect(document.activeElement).not.toBe(added);
    expect(enter(add)).toBe(true);
    await drawn();
    expect(container.querySelectorAll("input:not([type=radio])")).toHaveLength(4);
    expect(enter(added as Element, { key: "a" })).toBe(false);
    expect(enter(added as Element, { isComposing: true })).toBe(false);
    expect(enter(container.querySelector("[type=radio]") as Element)).toBe(false);
    (container.lastElementChild as HTMLElement).click();
    expect(container.lastElementChild?.hasAttribute("tabindex")).toBe(false);
    eased.dispose();
    expect(enter(add)).toBe(false);
  });

  it("copes with a link that is taken away while it is pressed", async () => {
    const { add, eased } = panel();
    const event = new MouseEvent("click", { bubbles: true });
    add.addEventListener("click", () => add.remove());
    add.dispatchEvent(event);
    await drawn();
    expect(document.activeElement).toBe(document.body);
    eased.dispose();
  });

  it("does the same in a panel that opens later, and copes without options", async () => {
    const { container } = panel();
    const later = document.createElement("div");
    later.dataset.uComp = "sidebar";
    later.innerHTML = "<a>Add</a>";
    container.append(later);
    await drawn();
    const add = later.querySelector("a") as HTMLElement;
    expect(add.tabIndex).toBe(0);
    add.click();
    await drawn();
    expect(document.activeElement).toBe(document.body);
  });
});
