// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom

import type { ChipRef, ResolvedChip } from "@jeswr/suite-sdk/chips/core";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  Chip,
  ChipEditorTools,
  ChipPicker,
  ChipPickerAnchor,
  type ChipSearch,
  ChipText,
  ChipTextarea,
} from "../src/chips.js";

const bob: ChipRef = { iri: "https://bob.example/#me", label: "Bob", kind: "person" };
const file: ChipRef = { iri: "https://pod.example/file", label: "File", kind: "file" };

describe("Chip", () => {
  it("renders the stored label, resolves a live title and exposes a card on focus", async () => {
    const resolve = vi.fn(
      async (): Promise<ResolvedChip> => ({
        ...bob,
        label: "Robert",
        icon: "person",
        readable: true,
        owner: "https://owner.example/#me",
      }),
    );
    render(<Chip resolveOnMount reference={bob} resolve={resolve} href="/contacts" />);
    const anchor = await screen.findByRole("link", { name: "Robert" });
    expect(anchor.getAttribute("href")).toBe("/contacts");
    fireEvent.focus(anchor);
    expect(await screen.findByRole("link", { name: "Open Robert" })).toBeTruthy();
    expect(screen.getByText("Owner: https://owner.example/#me")).toBeTruthy();
    fireEvent.keyDown(anchor, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("link", { name: "Open Robert" })).toBeNull());
  });
  it("uses the original IRI and a lock when metadata is unavailable", async () => {
    render(
      <Chip
        resolveOnMount
        reference={bob}
        href="/contacts"
        resolve={async () => {
          throw new Error("denied");
        }}
      />,
    );
    const anchor = screen.getByRole("link", { name: "Bob" });
    await waitFor(() => expect(anchor.getAttribute("href")).toBe(bob.iri));
    fireEvent.focus(anchor);
    expect(await screen.findByText("Private or unavailable")).toBeTruthy();
    expect(anchor.querySelector("svg.lucide-lock")).toBeTruthy();
  });
  it("says that an item is gone, and offers to take its link out", async () => {
    const remove = vi.fn();
    const resolve = async () => ({ ...file, readable: false, gone: true, icon: "lock" as const });
    const view = render(
      <Chip resolveOnMount reference={file} resolve={resolve} onRemove={remove} />,
    );
    const anchor = screen.getByRole("link", { name: file.label });
    await waitFor(() => expect(anchor.dataset.unreadable).toBe("true"));
    fireEvent.focus(anchor);
    expect(await screen.findByText("Deleted, or not shared with you")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Remove link" }));
    expect(remove).toHaveBeenCalledOnce();
    view.rerender(<Chip resolveOnMount reference={file} resolve={resolve} />);
    expect(screen.queryByRole("button", { name: "Remove link" })).toBeNull();
  });
  it("fences stale resolutions and refuses unsafe links", async () => {
    let finish!: (value: ResolvedChip) => void;
    const resolve = () =>
      new Promise<ResolvedChip>((done) => {
        finish = done;
      });
    const view = render(<Chip resolveOnMount reference={bob} resolve={resolve} />);
    view.rerender(<Chip reference={file} />);
    await act(async () => finish({ ...bob, label: "Stale", icon: "person", readable: true }));
    expect(screen.queryByText("Stale")).toBeNull();
    view.rerender(<Chip reference={{ ...bob, iri: "javascript:bad" }} />);
    expect(screen.queryByRole("link")).toBeNull();
  });
});

describe("Chip in an editor", () => {
  const event: ChipRef = { iri: "https://pod.example/e", label: "Launch", kind: "event" };
  const card = () => screen.queryByRole("link", { name: "Open Launch" });
  function setup(editing = true) {
    const onSelect = vi.fn(() => {
      if (editing) screen.getByTestId("text").focus();
      return editing;
    });
    const tree = (selected: boolean) => (
      <div role="dialog" aria-label="Note">
        <div data-testid="text" tabIndex={-1} />
        <Chip reference={event} selected={selected} onSelect={onSelect} />
      </div>
    );
    const view = render(tree(false));
    return {
      onSelect,
      chip: screen.getByRole("link", { name: "Launch" }),
      select: (selected: boolean) => view.rerender(tree(selected)),
    };
  }
  it("selects on a click and shows the card, which stays until the selection moves", async () => {
    const { chip, onSelect, select } = setup();
    // A press focuses the link first; giving that focus to the text must not close the card.
    act(() => chip.focus());
    expect(fireEvent.click(chip, { detail: 1 })).toBe(false);
    expect(onSelect).toHaveBeenCalledTimes(1);
    select(true);
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(card()?.getAttribute("href")).toBe(event.iri);
    expect(screen.getByRole("dialog").contains(card())).toBe(true);
    expect(document.activeElement).toBe(screen.getByTestId("text"));
    select(false);
    await waitFor(() => expect(card()).toBeNull());
  });
  it("leaves clicks with a modifier key, and clicks while reading, to the browser", () => {
    const editing = setup();
    for (const key of ["ctrlKey", "metaKey", "shiftKey", "altKey"])
      expect(fireEvent.click(editing.chip, { detail: 1, [key]: true })).toBe(true);
    expect(editing.onSelect).not.toHaveBeenCalled();
  });
  it("opens the item with one click while the text is only read", () => {
    const reading = setup(false);
    expect(fireEvent.click(reading.chip, { detail: 1 })).toBe(true);
    expect(reading.onSelect).toHaveBeenCalledTimes(1);
    expect(card()).toBeNull();
  });
  it("takes the keyboard to the card's link and back again", async () => {
    const { chip } = setup();
    const text = screen.getByTestId("text");
    for (const key of ["Escape", "Tab"]) {
      expect(fireEvent.click(chip, { detail: 0 })).toBe(false);
      await waitFor(() => expect(document.activeElement).toBe(card()));
      fireEvent.keyDown(card() as Element, { key });
      await waitFor(() => expect(card()).toBeNull());
      expect(document.activeElement).toBe(text);
    }
    // The card may already be there, because the pointer rests on the item.
    fireEvent.click(chip, { detail: 1 });
    await waitFor(() => expect(card()).toBeTruthy());
    fireEvent.click(chip, { detail: 0 });
    expect(document.activeElement).toBe(card());
    fireEvent.keyDown(card() as Element, { key: "ArrowDown" });
    expect(document.activeElement).toBe(card());
  });
  it("stays closed after Escape although the pointer has only just reached the item", async () => {
    const { chip } = setup();
    fireEvent.pointerEnter(chip, { pointerType: "mouse" });
    fireEvent.click(chip, { detail: 1 });
    fireEvent.keyDown(chip, { key: "Escape" });
    await new Promise((resolve) => setTimeout(resolve, 350));
    expect(card()).toBeNull();
    fireEvent.pointerEnter(chip, { pointerType: "mouse" });
    await waitFor(() => expect(card()).toBeTruthy());
  });
  it("lists what things are in words people use", async () => {
    const kinds = { doc: "document", sheet: "spreadsheet", presentation: "presentation" } as const;
    const refs = Object.keys(kinds).map((kind) => ({ ...file, iri: file.iri + kind, kind }));
    render(
      <ChipPicker search={async () => refs as ChipRef[]} onChoose={() => {}} onClose={() => {}} />,
    );
    await screen.findByRole("option", { name: "File (document)" });
    expect(screen.getAllByRole("option").map((option) => option.lastChild?.textContent)).toEqual(
      Object.values(kinds),
    );
  });
  it("keeps its card until focus has reached the next control, so a dialog does not take it back", async () => {
    render(
      <>
        <Chip reference={bob} href="/contacts" />
        <button type="button">Next</button>
      </>,
    );
    act(() => screen.getByRole("link", { name: "Bob" }).focus());
    const card = await screen.findByRole("link", { name: "Open Bob" });
    let shownOnArrival: boolean | undefined;
    const next = screen.getByRole("button", { name: "Next" });
    next.addEventListener("focus", () => {
      shownOnArrival = card.isConnected;
    });
    act(() => next.focus());
    expect(shownOnArrival).toBe(true);
    await waitFor(() => expect(card.isConnected).toBe(false));
    expect(document.activeElement).toBe(next);
  });
  it("names the kind and leaves out an owner that isn't known", async () => {
    render(<Chip reference={event} />);
    fireEvent.focus(screen.getByRole("link", { name: "Launch" }));
    expect(await screen.findByText("Event")).toBeTruthy();
    expect(screen.queryByText(/Owner/)).toBeNull();
  });
});

describe("ChipPicker", () => {
  it("debounces search and supports arrows, selection, Escape and Tab", async () => {
    const search = vi.fn(async () => [bob, file]);
    const choose = vi.fn();
    const close = vi.fn();
    render(<ChipPicker search={search} onChoose={choose} onClose={close} />);
    const combo = screen.getByRole("combobox");
    expect(document.activeElement).toBe(combo);
    await screen.findByRole("option", { name: "Bob (person)" });
    fireEvent.keyDown(combo, { key: "ArrowDown" });
    expect(screen.getByRole("option", { name: "File (file)" }).getAttribute("aria-selected")).toBe(
      "true",
    );
    fireEvent.keyDown(combo, { key: "ArrowDown" });
    fireEvent.keyDown(combo, { key: "ArrowUp" });
    fireEvent.keyDown(combo, { key: "Enter" });
    expect(choose).toHaveBeenCalledWith(file);
    fireEvent.keyDown(combo, { key: "Escape" });
    fireEvent.keyDown(combo, { key: "Tab" });
    expect(close).toHaveBeenCalledTimes(2);
    expect(close.mock.calls).toEqual([[true], [false]]);
    fireEvent.keyDown(combo, { key: "Enter", isComposing: true });
    expect(choose).toHaveBeenCalledTimes(1);
  });
  it("ignores stale success and failure, exposes no matches and search errors", async () => {
    const pending: {
      query: string;
      signal: AbortSignal;
      resolve: (refs: ChipRef[]) => void;
      reject: () => void;
    }[] = [];
    const search = (query: string, signal: AbortSignal) =>
      new Promise<ChipRef[]>((resolve, reject) =>
        pending.push({ query, signal, resolve, reject: () => reject(new Error("failed")) }),
      );
    render(<ChipPicker search={search} onChoose={vi.fn()} onClose={vi.fn()} />);
    await waitFor(() => expect(pending).toHaveLength(1));
    const combo = screen.getByRole("combobox");
    fireEvent.change(combo, { target: { value: "new" } });
    await waitFor(() => expect(pending).toHaveLength(2));
    expect(pending[0]?.signal.aborted).toBe(true);
    await act(async () => pending[0]?.resolve([bob]));
    expect(screen.queryByRole("option")).toBeNull();
    await act(async () => pending[1]?.resolve([]));
    expect(screen.getByText("No matches")).toBeTruthy();
    fireEvent.keyDown(combo, { key: "ArrowDown" });
    fireEvent.keyDown(combo, { key: "Enter" });
    fireEvent.change(combo, { target: { value: "fail" } });
    await waitFor(() => expect(pending).toHaveLength(3));
    await act(async () => pending[2]?.reject());
    expect(screen.getByText("Couldn't search. Try again.")).toBeTruthy();
  });
  it("shows what is found while the search goes on, and keeps the chosen item chosen", async () => {
    let found: ((refs: ChipRef[]) => void) | undefined;
    let finish: (refs: ChipRef[]) => void = () => {};
    const search: ChipSearch = (_query, _signal, early) => {
      found = early;
      return new Promise((resolve) => {
        finish = resolve;
      });
    };
    const choose = vi.fn();
    render(<ChipPicker search={search} onChoose={choose} onClose={vi.fn()} />);
    await waitFor(() => expect(found).toBeDefined());
    act(() => found?.([]));
    // Nothing yet is not "No matches".
    expect(screen.getByText("Searching…")).toBeTruthy();
    act(() => found?.([bob]));
    expect(screen.getByRole("option", { name: "Bob (person)" })).toBeTruthy();
    expect(screen.getByText("Searching…")).toBeTruthy();
    await act(async () => finish([file, bob]));
    expect(screen.queryByText("Searching…")).toBeNull();
    fireEvent.keyDown(screen.getByRole("combobox"), { key: "Enter" });
    expect(choose).toHaveBeenCalledWith(bob);
  });
  it("stays inside the dialog whose text asked for it", () => {
    render(
      <div role="dialog" aria-label="Note">
        <input aria-label="Text" />
      </div>,
    );
    screen.getByLabelText("Text").focus();
    render(<ChipPickerAnchor>Inside</ChipPickerAnchor>);
    expect(screen.getByRole("dialog").textContent).toBe("Inside");
    act(() => (document.activeElement as HTMLElement).blur());
    render(<ChipPickerAnchor>Outside</ChipPickerAnchor>);
    expect(screen.getByText("Outside").parentElement).toBe(document.body);
  });
  it("supports pointer selection and closes on focus leaving the picker", async () => {
    const choose = vi.fn();
    const close = vi.fn();
    render(<ChipPicker search={async () => [bob]} onChoose={choose} onClose={close} />);
    const option = await screen.findByRole("option");
    fireEvent.mouseMove(option);
    fireEvent.mouseDown(option);
    fireEvent.click(option);
    expect(choose).toHaveBeenCalledWith(bob);
    fireEvent.blur(screen.getByRole("combobox"), { relatedTarget: document.body });
    expect(close).toHaveBeenCalled();
  });
});

describe("chip composer controls", () => {
  it("defers foreign metadata until focus or hover and never resolves unsafe refs", async () => {
    const resolve = vi.fn(async () => ({
      ...bob,
      label: "Robert",
      icon: "person" as const,
      readable: true,
    }));
    const view = render(<Chip reference={bob} resolve={resolve} />);
    expect(resolve).not.toHaveBeenCalled();
    fireEvent.focus(screen.getByRole("link", { name: "Bob" }));
    await screen.findByRole("link", { name: "Robert" });
    expect(resolve).toHaveBeenCalledTimes(1);
    view.rerender(
      <Chip reference={{ ...bob, iri: "javascript:bad" }} resolve={resolve} resolveOnMount />,
    );
    expect(screen.queryByRole("link")).toBeNull();
    expect(resolve).toHaveBeenCalledTimes(1);
    view.unmount();
    render(<Chip reference={file} resolve={resolve} />);
    fireEvent.pointerEnter(screen.getByRole("link", { name: "File" }), { pointerType: "mouse" });
    await waitFor(() => expect(resolve).toHaveBeenCalledTimes(2));
  });
  it("forwards blur saves, keeps a dismissed @ closed, and leaves focus on an outside control", async () => {
    const blur = vi.fn();
    function Field() {
      const [value, setValue] = useState("");
      return (
        <>
          <ChipTextarea
            aria-label="Description"
            value={value}
            onChange={(event) => setValue(event.target.value)}
            onBlur={blur}
            search={async () => [bob]}
          />
          <button type="button">Other field</button>
        </>
      );
    }
    render(<Field />);
    const field = screen.getByRole("textbox", { name: "Description" });
    fireEvent.change(field, { target: { value: "@", selectionStart: 1 } });
    let combo = await screen.findByRole("combobox");
    fireEvent.blur(field, { relatedTarget: combo });
    expect(blur).toHaveBeenCalled();
    fireEvent.keyDown(combo, { key: "Escape" });
    expect(document.activeElement).toBe(field);
    fireEvent.change(field, { target: { value: "@B", selectionStart: 2 } });
    expect(screen.queryByRole("combobox")).toBeNull();
    fireEvent.change(field, { target: { value: "", selectionStart: 0 } });
    fireEvent.change(field, { target: { value: "@", selectionStart: 1 } });
    combo = await screen.findByRole("combobox");
    const other = screen.getByRole("button", { name: "Other field" });
    act(() => other.focus());
    fireEvent.blur(combo, { relatedTarget: other });
    expect(document.activeElement).toBe(other);
    expect(screen.queryByRole("combobox")).toBeNull();
  });
  it("preserves controlled changes when choosing a chip and does not refocus on Tab", async () => {
    function Field() {
      const [value, setValue] = useState("");
      return (
        <ChipTextarea
          aria-label="Message"
          value={value}
          onChange={(event) => setValue(event.target.value)}
          search={async () => [bob]}
        />
      );
    }
    render(<Field />);
    const field = screen.getByRole("textbox", { name: "Message" }) as HTMLTextAreaElement;
    fireEvent.change(field, { target: { value: "Hi @", selectionStart: 4 } });
    const option = await screen.findByRole("option");
    fireEvent.mouseDown(option);
    fireEvent.click(option);
    expect(field.value).toBe(`Hi @[Bob](${bob.iri} "chip:person") `);
    expect(document.activeElement).toBe(field);
    fireEvent.change(field, { target: { value: "@", selectionStart: 1 } });
    const focus = vi.spyOn(field, "focus");
    fireEvent.keyDown(await screen.findByRole("combobox"), { key: "Tab" });
    expect(focus).not.toHaveBeenCalled();
  });
  it("shares rich editor dismissal, insertion and focus handling through a small adapter", async () => {
    let listener = () => {};
    let query: { from: number; to: number; query: string; asked?: boolean } | null = {
      from: 1,
      to: 2,
      query: "",
    };
    const unsubscribe = vi.fn();
    const editor = {
      query: () => query,
      subscribe: (fn: () => void) => {
        listener = fn;
        return unsubscribe;
      },
      focus: vi.fn(),
      insert: vi.fn(),
    };
    const view = render(<ChipEditorTools editor={editor} search={async () => [bob]} />);
    act(listener);
    fireEvent.keyDown(await screen.findByRole("combobox"), { key: "Escape" });
    expect(editor.focus).toHaveBeenCalledTimes(1);
    act(listener);
    expect(screen.queryByRole("combobox")).toBeNull();
    // A menu that offers items opens the list even there; it used to do nothing.
    query = { from: 1, to: 1, query: "", asked: true };
    act(listener);
    fireEvent.keyDown(await screen.findByRole("combobox"), { key: "Escape" });
    editor.focus.mockClear();
    editor.focus();
    query = null;
    act(listener);
    query = { from: 1, to: 2, query: "" };
    act(listener);
    fireEvent.click(await screen.findByRole("option"));
    expect(editor.insert).toHaveBeenCalledWith(query, bob);
    act(listener);
    const other = document.createElement("button");
    document.body.append(other);
    const combo = await screen.findByRole("combobox");
    act(() => other.focus());
    fireEvent.blur(combo, { relatedTarget: other });
    expect(editor.focus).toHaveBeenCalledTimes(1);
    other.remove();
    view.rerender(<ChipEditorTools editor={null} search={async () => []} />);
    expect(unsubscribe).toHaveBeenCalled();
  });
});

it("renders structured text through the default chip and optional application adapters", () => {
  const text = `Before @[Bob](${bob.iri} "chip:person") after`;
  const view = render(<ChipText text={text} />);
  expect(screen.getByRole("link", { name: "Bob" }).getAttribute("href")).toBe(bob.iri);
  expect(view.container.textContent).toBe("Before Bob after");
  view.rerender(
    <ChipText
      text={text}
      plain={(value) => <em>{value}</em>}
      renderChip={(ref) => <strong>{ref.label}</strong>}
    />,
  );
  expect(view.container.querySelector("strong")?.textContent).toBe("Bob");
  expect(view.container.querySelector("em")?.textContent).toBe("Before ");
});

describe("where the mention list opens", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });
  const open = (words: DOMRect | undefined) => {
    let listener = () => {};
    render(
      <ChipEditorTools
        search={async () => [bob]}
        editor={{
          query: () => ({ from: 4, to: 5, query: "" }),
          subscribe: (next) => {
            listener = next;
            return () => {};
          },
          focus: () => {},
          insert: () => {},
          place: ({ from }) => (from === 4 ? words : undefined),
        }}
      />,
    );
    act(() => listener());
    return document.querySelector(".suite-chip-picker-anchor") as HTMLElement;
  };
  it("sits under the words, or over them near the bottom, and inside the window", () => {
    const size = vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockImplementation(() => new DOMRect(0, 0, 300, 200));
    const words = new DOMRect(400, 100, 0, 20);
    const list = open(words);
    expect([list.style.left, list.style.top]).toEqual(["400px", "124px"]);
    // Near the lower right corner: over the words, moved in from the edge.
    Object.assign(words, { x: window.innerWidth - 20, y: window.innerHeight - 40 });
    fireEvent(window, new Event("resize"));
    expect([list.style.left, list.style.top]).toEqual([
      `${window.innerWidth - 308}px`,
      `${window.innerHeight - 244}px`,
    ]);
    size.mockRestore();
  });
  /** Gives the measured copy of a field, and everything else, a size: jsdom draws nothing. */
  const drawn = (rects: (node: HTMLElement) => DOMRect | undefined) => {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
      this: HTMLElement,
    ) {
      return rects(this) ?? new DOMRect(0, 0, 300, 200);
    });
    // The mark stands at the "@": 10px a character along, 20px a line down.
    const text = (mark: HTMLElement) => (mark.parentElement?.textContent ?? "").slice(0, -1);
    vi.spyOn(HTMLElement.prototype, "offsetLeft", "get").mockImplementation(function (
      this: HTMLElement,
    ) {
      return (text(this).split("\n").at(-1)?.length ?? 0) * 10;
    });
    vi.spyOn(HTMLElement.prototype, "offsetTop", "get").mockImplementation(function (
      this: HTMLElement,
    ) {
      return (text(this).split("\n").length - 1) * 20;
    });
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(20);
  };
  const anchor = () => document.querySelector(".suite-chip-picker-anchor") as HTMLElement;
  it("sits under the @ of a plain text field, over it above a phone's keyboard", () => {
    let field = new DOMRect(50, 100, 300, 200);
    drawn((node) => (node instanceof HTMLTextAreaElement ? field : undefined));
    const view = Object.assign(new EventTarget(), {
      offsetTop: 0,
      offsetLeft: 0,
      width: 1000,
      height: 800,
    });
    vi.stubGlobal("visualViewport", view);
    function Field() {
      const [value, setValue] = useState("");
      return (
        <ChipTextarea
          aria-label="Text"
          value={value}
          onChange={(event) => setValue(event.target.value)}
          search={async () => [bob]}
        />
      );
    }
    render(<Field />);
    const node = screen.getByLabelText("Text");
    fireEvent.change(node, { target: { value: "one\nto @", selectionStart: 8 } });
    // Second line, fourth character.
    expect([anchor().style.left, anchor().style.top]).toEqual(["80px", "144px"]);
    // The keyboard opens: the rest of the screen is 400px, and the text is near its end.
    field = new DOMRect(50, 320, 300, 60);
    Object.assign(view, { width: 390, height: 400 });
    act(() => void view.dispatchEvent(new Event("resize")));
    expect([anchor().style.left, anchor().style.top]).toEqual(["80px", "136px"]);
    expect(anchor().style.maxHeight).toBe("328px");
    // The "@" is scrolled out of its field: the list stays at the field's edge.
    node.scrollTop = 200;
    fireEvent.scroll(node);
    expect(anchor().style.top).toBe("116px");
  });
  it("opens at the cursor of editable text when the editor can't say where the words are", () => {
    drawn(() => undefined);
    const text = document.createElement("div");
    text.contentEditable = "true";
    text.setAttribute("contenteditable", "true");
    text.tabIndex = 0;
    text.textContent = "Hi @";
    document.body.append(text);
    text.focus();
    document.getSelection()?.collapse(text.firstChild, 4);
    const rects = Range.prototype.getClientRects;
    let line: DOMRect[] = [new DOMRect(120, 60, 0, 20)];
    Range.prototype.getClientRects = () => line as unknown as DOMRectList;
    expect([open(undefined).style.left, anchor().style.top]).toEqual(["120px", "84px"]);
    // Nothing is drawn at the cursor of an empty line: the line itself is used.
    line = [];
    fireEvent(window, new Event("resize"));
    expect(anchor().style.top).toBe("204px");
    text.remove();
    fireEvent(window, new Event("resize"));
    expect(anchor().style.top).toBe("204px");
    Range.prototype.getClientRects = rects;
  });
  it("stays in the corner when there is no text cursor at all", () => {
    expect(open(undefined).style.top).toBe("");
  });
});
