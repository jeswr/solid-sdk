// AUTHORED-BY GPT-6.3 Astra
import { newDeck, newSlide, type Slide, type SlideObject } from "@jeswr/solid-slides";
import { useState } from "react";
import { expect, it, vi } from "vitest";
import {
  type ObjectEditing,
  readClipboard,
  useObjects,
  writeClipboard,
} from "../../src/apps/slides/components/use-objects";
import { act, h, mount } from "../drive-ui-dom";

const box = (id: string, x: number, group?: string): SlideObject => ({
  id,
  x,
  y: 20,
  width: 100,
  height: 50,
  shape: "ellipse",
  ...(group === undefined ? {} : { group }),
});
async function scene(objects: SlideObject[], own?: SlideObject) {
  const original: Slide = {
    ...newSlide("s"),
    objects,
    ...(own?.image ? { image: own.image, layout: "image" } : {}),
  };
  const deck = newDeck();
  const changes = vi.fn();
  const focus = vi.fn();
  const announce = vi.fn();
  const now = { slide: original, editor: undefined as unknown as ObjectEditing };
  function Scene() {
    const [slide, setSlide] = useState(original);
    now.slide = slide;
    now.editor = useObjects({
      slide,
      deck,
      own: slide.objects?.some((item) => item.id === own?.id) ? undefined : own,
      sized: true,
      onSize: () => {},
      announce,
      focusStage: focus,
      editSlide: (_id, edit, typing) => {
        changes(typing);
        setSlide(edit);
      },
    });
    return null;
  }
  await mount(h(Scene));
  return { now, changes, focus, announce, chosen: () => now.editor.chosen.map((o) => o.id) };
}
it("groups and ungroups in one edit, with the layout picture beside the other members", async () => {
  const image = { ...box("own", 0), image: "https://pod.example/p.png", alt: "Blue" };
  const { now, changes, chosen } = await scene([box("a", 200), box("b", 300)], image);
  await act(async () => now.editor.choose(["own", "b"]));
  await act(async () => now.editor.group());
  expect(changes).toHaveBeenCalledTimes(1);
  expect(chosen()).toEqual(["own", "b"]);
  expect(now.editor.units).toHaveLength(1);
  const name = now.editor.chosen[0]?.group;
  expect(name).toBeTypeOf("string");
  expect(now.editor.chosen[1]?.group).toBe(name);
  expect(now.slide.image).toBe(image.image);
  await act(async () => now.editor.choose(["b"]));
  expect(chosen()).toEqual(["own", "b"]);
  await act(async () => now.editor.ungroup());
  expect(changes).toHaveBeenCalledTimes(2);
  expect(now.slide.objects?.every((o) => o.group === undefined)).toBe(true);
  await act(async () => now.editor.choose(["own"]));
  expect(chosen()).toEqual(["own"]);
});
it("moves and resizes as one, then lets a person work on a member and leave again", async () => {
  const { now, changes, chosen } = await scene([box("a", 0, "name"), box("b", 200, "name")]);
  await act(async () => now.editor.choose(["b"]));
  expect(chosen()).toEqual(["a", "b"]);
  await act(async () => now.editor.nudge({ x: 10, y: 0 }, false));
  expect(now.slide.objects?.map((o) => o.x)).toEqual([10, 210]);
  await act(async () => now.editor.nudge({ x: 300, y: 0 }, true));
  expect(now.slide.objects?.map((o) => [o.x, o.width])).toEqual([
    [10, 200],
    [410, 200],
  ]);
  await act(async () => now.editor.enter("b"));
  expect(chosen()).toEqual(["b"]);
  await act(async () => now.editor.nudge({ x: 10, y: 0 }, false));
  expect(now.slide.objects?.map((o) => o.x)).toEqual([10, 420]);
  await act(async () => now.editor.leave());
  expect(chosen()).toEqual(["a", "b"]);
  expect(changes).toHaveBeenCalledTimes(3);
  await act(async () => now.editor.enter("a"));
  await act(async () => now.editor.remove(["a"]));
  expect(now.slide.objects).toHaveLength(1);
  expect(now.slide.objects?.[0]?.group).toBeUndefined();
});
it("toggles whole groups and makes a copy that can be selected on its own", async () => {
  const { now, changes, chosen } = await scene([
    box("a", 0, "g"),
    box("b", 200, "g"),
    box("c", 400),
  ]);
  await act(async () => now.editor.choose(["c"]));
  await act(async () => now.editor.toggle("a"));
  expect(chosen()).toEqual(["a", "b", "c"]);
  await act(async () => now.editor.toggle("b"));
  expect(chosen()).toEqual(["c"]);
  await act(async () => now.editor.choose(["b"]));
  await act(async () => {
    now.editor.duplicate();
  });
  expect(now.slide.objects).toHaveLength(5);
  expect(chosen()).toHaveLength(2);
  expect(now.editor.chosen[0]?.group).not.toBe("g");
  expect(now.editor.chosen[0]?.group).toBe(now.editor.chosen[1]?.group);
  await act(async () => now.editor.choose(["b"]));
  expect(chosen()).toEqual(["a", "b"]);
  expect(changes).toHaveBeenCalledTimes(1);
});
it("keeps the undo steps of selections with punctuation in their names apart", async () => {
  const { now, changes } = await scene([
    box("a,b", 0, "one"),
    box("c", 100, "one"),
    box("a", 200, "two"),
    box("b,c", 300, "two"),
  ]);
  for (const name of ["a,b", "a"]) {
    await act(() => now.editor.choose([name]));
    await act(() => now.editor.nudge({ x: 1, y: 0 }, false));
  }
  const [first, second] = changes.mock.calls;
  expect(first?.[0]).toBeTruthy();
  expect(second?.[0]).not.toBe(first?.[0]);
});
it("pastes the whole selection even when a group crosses the 200th object", () => {
  const objects = Array.from({ length: 201 }, (_, at) => box(String(at), at, "all"));
  const saved = new Map<string, string>();
  const data = {
    setData: (name: string, text: string) => saved.set(name, text),
    getData: (name: string) => saved.get(name),
  } as unknown as DataTransfer;
  writeClipboard(data, "https://pod.example/slides/a.ttl", objects);
  expect(readClipboard(data)?.objects).toEqual(objects);
});
it("accepts a clipboard selection only from a valid web address", () => {
  for (const from of ["not a link", "data:text/plain,hi", "https://user@pod.example/a.ttl"]) {
    const data = {
      getData: () => JSON.stringify({ from, objects: [box("ok", 0)] }),
    } as unknown as DataTransfer;
    expect(readClipboard(data)).toBeUndefined();
  }
});
it("resizes each selected group as one alongside other choices", async () => {
  const { now, changes } = await scene([box("a", 0, "g"), box("b", 200, "g"), box("c", 450)]);
  await act(() => now.editor.choose(["a", "c"]));
  await act(() => now.editor.nudge({ x: 300, y: 0 }, true));
  expect(now.slide.objects?.map(({ x, width }) => [x, width])).toEqual([
    [0, 200],
    [400, 200],
    [450, 400],
  ]);
  expect(changes).toHaveBeenCalledOnce();
});
