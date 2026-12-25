// AUTHORED-BY GPT-6.3 Astra
import type { SlideObject } from "@jeswr/solid-slides";
import type { ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { type ObjectDrag, ObjectLayer } from "../../src/apps/slides/components/object-layer";
import type { ObjectEditing } from "../../src/apps/slides/components/use-objects";
import { act, h, mount } from "../drive-ui-dom";

afterEach(() => vi.restoreAllMocks());
let type: (text: string) => void;
vi.mock("../../src/apps/slides/components/slide-fields", () => ({
  SlideTextField: ({ onChange }: { onChange: typeof type }) => {
    type = onChange;
    return null;
  },
}));
vi.mock("../../src/apps/slides/components/slide-objects", () => ({
  ObjectView: ({ children }: { children: ReactNode }) =>
    h("div", { className: "sld-fit" }, children),
}));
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
