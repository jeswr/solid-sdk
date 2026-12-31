// AUTHORED-BY GPT-6.3 Astra
import type { SlideObject } from "@jeswr/solid-slides";
import type { ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { type ObjectDrag, ObjectLayer } from "../../src/apps/slides/components/object-layer";
import type { ObjectEditing } from "../../src/apps/slides/components/use-objects";
import { act, h, key, mount } from "../drive-ui-dom";

afterEach(() => vi.restoreAllMocks());
let type: (text: string, separate?: boolean) => void;
vi.mock("../../src/apps/slides/components/slide-fields", () => ({
  SlideTextField: ({ onChange }: { onChange: typeof type }) => {
    type = onChange;
    return null;
  },
}));
vi.mock("../../src/apps/slides/components/slide-objects", () => ({
  placeOf: () => ({}),
  ObjectView: ({ children }: { children: ReactNode }) =>
    h("div", { className: "sld-fit" }, children),
}));
it("keeps keyboard selection among objects on both sides of the text until Tab leaves the last", async () => {
  const back = { id: "back", x: 0, y: 0, width: 100, height: 32, text: "Back", behindText: true };
  const front = { ...back, id: "front", text: "Front", behindText: false };
  const objects = [back, front];
  const editing = {
    picking: true,
    selected: new Set([back.id]),
    chosenIds: [back.id],
    names: new Map(),
    chosen: [back],
    drawn: objects,
    objects,
    units: [[back]],
    choose: vi.fn(),
  } as unknown as ObjectEditing;
  const layer = (behind: boolean) =>
    h(ObjectLayer, {
      behind,
      editing,
      drag: { shown: (object: SlideObject) => object } as unknown as ObjectDrag,
      help: "help",
      coarse: false,
      onDescribe: vi.fn(),
      onEditor: vi.fn(),
      onLink: vi.fn(),
    });
  const view = await mount(
    h("div", { className: "sld-editing" }, layer(true), h("textarea"), layer(false)),
  );
  const [first, last] = [...view.host.querySelectorAll<HTMLButtonElement>(".sld-object-hit")] as [
    HTMLButtonElement,
    HTMLButtonElement,
  ];
  await act(() => first.focus());
  await key(first, "Tab");
  expect(document.activeElement).toBe(last);
  const leave = new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true });
  await act(() => last.dispatchEvent(leave));
  expect(leave.defaultPrevented).toBe(false);
  await key(last, "Tab", true);
  expect(document.activeElement).toBe(first);
  expect(editing.choose).not.toHaveBeenCalled();
  await view.unmount();
});
it("keeps growth after a table edit in the same undo step as that edit alone", async () => {
  const change = vi.fn();
  const layer = (text: string) => {
    const writing = { id: "table", x: 0, y: 0, width: 240, height: 65, text };
    return h(ObjectLayer, {
      behind: false,
      editing: { writing, drawn: [writing], change } as unknown as ObjectEditing,
      drag: { shown: (object: SlideObject) => object } as unknown as ObjectDrag,
      help: "help",
      coarse: false,
      onDescribe: vi.fn(),
      onEditor: vi.fn(),
      onLink: vi.fn(),
    });
  };
  vi.spyOn(window.HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(130);
  const view = await mount(layer("A"));
  for (const edit of ["A<br>B", "A<br>B<br>C"]) {
    await act(() => type(edit, true));
    await view.render(layer(edit));
  }
  expect(change).toHaveBeenCalledTimes(4);
  const steps = change.mock.calls.map(([, , options]) => options.typing);
  expect(steps[0]).toBeTruthy();
  expect(steps[0]).not.toBe("text");
  expect(steps[0]).toEqual(steps[1]);
  expect(steps[2]).not.toEqual(steps[0]);
  expect(steps[2]).toEqual(steps[3]);
  await view.unmount();
});

it("preserves the chosen size when entering a text box, receiving a change or undoing typing", async () => {
  const base: SlideObject = {
    id: "a",
    x: 0,
    y: 0,
    width: 100,
    height: 32,
    text: "Made to fit",
    group: "g",
  };
  vi.spyOn(window.HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(130);
  const change = vi.fn();
  const layer = (text: string) => {
    const writing = { ...base, text };
    return h(ObjectLayer, {
      behind: false,
      editing: { writing, drawn: [writing], change } as unknown as ObjectEditing,
      drag: { shown: (object: SlideObject) => object } as unknown as ObjectDrag,
      help: "help",
      coarse: false,
      onDescribe: vi.fn(),
      onEditor: vi.fn(),
      onLink: vi.fn(),
    });
  };
  const view = await mount(layer("Made to fit"));
  await view.render(layer("From the other tab"));
  expect(change).not.toHaveBeenCalled();
  await act(() => type("My new line"));
  await view.render(layer("My new line"));
  expect(change).toHaveBeenCalledTimes(2);
  expect(change).toHaveBeenLastCalledWith(["a"], { height: 138 }, { typing: "text" });
  await view.render(layer("From the other tab"));
  await view.render(layer("My new line"));
  expect(change).toHaveBeenCalledTimes(2);
});
