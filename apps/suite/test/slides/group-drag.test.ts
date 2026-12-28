// AUTHORED-BY GPT-6.3 Astra
import type { SlideObject } from "@jeswr/solid-slides";
import type { PointerEvent as ReactPointerEvent } from "react";
import { expect, it, vi } from "vitest";
import { type ObjectDrag, useObjectDrag } from "../../src/apps/slides/components/object-layer";
import type { ObjectEditing } from "../../src/apps/slides/components/use-objects";
import { act, h, mount } from "../drive-ui-dom";

const original: SlideObject[] = [
  { id: "one", x: 30, y: 40, width: 140, height: 100, group: "title", text: "First", textSize: 20 },
  {
    id: "two",
    x: 280,
    y: 40,
    width: 140,
    height: 100,
    group: "title",
    shape: "rectangle",
    stroke: "accent",
    strokeWidth: 2,
  },
];
async function drag(kind: Parameters<ObjectDrag["start"]>[1], inside = false) {
  const change = vi.fn(),
    announce = vi.fn();
  const stage = document.createElement("div");
  stage.getBoundingClientRect = () => new DOMRect(0, 0, 960, 540);
  let drag!: ObjectDrag;
  const Grip = ({ objects }: { objects: SlideObject[] }) => {
    drag = useObjectDrag(
      {
        change,
        announce,
        objects,
        slideId: "s",
        inside: inside ? "title" : undefined,
      } as unknown as ObjectEditing,
      { current: stage },
      540,
    );
    return null;
  };
  const view = await mount(h(Grip, { objects: original }));
  await act(() =>
    drag.start(
      { pointerId: 1, clientX: 420, clientY: 140 } as ReactPointerEvent,
      kind,
      inside ? ["one"] : ["one", "two"],
    ),
  );
  const dispatch = (name: string) =>
    act(() =>
      window.dispatchEvent(
        Object.assign(new MouseEvent(name, { clientX: 615, clientY: 190, ctrlKey: true }), {
          pointerId: 1,
        }),
      ),
    );
  await dispatch("pointermove");
  return {
    change,
    announce,
    refresh: (objects: SlideObject[]) => view.render(h(Grip, { objects })),
    end: () => dispatch("pointerup"),
  };
}
it("keeps a group intact when another window adds a member during a drag", async () => {
  const { refresh, change, end, announce } = await drag("move");
  await refresh([...original, { ...(original[0] as SlideObject), id: "three", y: 300 }]);
  await end();
  expect(change).not.toHaveBeenCalled();
  expect(announce).toHaveBeenCalledWith(expect.stringMatching(/try again/i));
});
it.each([
  { textSize: 30 },
  { strokeWidth: 4 },
])("preserves a new scale from another tab during a resize %j", async (field) => {
  const { refresh, change, end } = await drag({ x: 1, y: 1 });
  await refresh(original.map((object) => ({ ...object, ...field })));
  await end();
  expect(change).not.toHaveBeenCalled();
});
it("applies a move when only the words changed and leaves those words alone", async () => {
  const { refresh, change, end } = await drag("move");
  await refresh(original.map((object) => ({ ...object, text: "New" })));
  await end();
  expect(change).toHaveBeenCalledOnce();
  expect(change.mock.calls[0]?.[1].get("one")).toEqual({ x: 225, y: 90 });
});
it("moves just the chosen member when working inside the group", async () => {
  const { change, end } = await drag("move", true);
  await end();
  expect(change.mock.calls[0]?.[0]).toEqual(["one"]);
});
