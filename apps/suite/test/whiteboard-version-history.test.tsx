// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
// Others may draw on a board while its version history is open.
import { createRequire } from "node:module";
import { emptyScene, rectangle, type Scene, setLabel } from "@jeswr/excalidraw-scene";
import { afterEach, expect, it, vi } from "vitest";
import "./drive-ui-dom";
import { VersionHistory } from "../src/apps/whiteboard/components/version-history";
import type { BoardVersion } from "../src/apps/whiteboard/lib/versions";

const { act, cleanup, fireEvent, render, screen } = createRequire(
  new URL("../../../packages/suite-ui/package.json", import.meta.url),
)(
  "@testing-library/react",
) as typeof import("../../../packages/suite-ui/node_modules/@testing-library/react");
afterEach(cleanup);

const drawing = (...ids: string[]): Scene => ({
  ...emptyScene(),
  elements: ids.map((id, i) => rectangle(i * 20, 0, 10, 10, { id })),
});
const version: BoardVersion = {
  url: "https://pod.example/b.versions/1.ttl",
  snapshot: "https://pod.example/b.versions/1.excalidraw",
  created: "2026-12-24T12:00:00.000Z",
  kind: "automatic",
  name: "First",
  creator: undefined,
};

it("shows the words and shapes of the chosen drawing once each, including a bound label", async () => {
  const board = setLabel(drawing("box", "other"), "box", "A long way across");
  const history = {
    list: async () => [version],
    load: async () => drawing("previous"),
    keep: vi.fn(),
  };
  render(
    <VersionHistory
      current={board}
      history={history}
      readOnly={false}
      onRestore={vi.fn()}
      onClose={vi.fn()}
    />,
  );
  await screen.findByRole("button", { name: /First/ });
  fireEvent.click(screen.getByRole("button", { name: "Zoom in on preview" }));
  expect(screen.getByRole("button", { name: "Fit preview" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "View as list" }));
  const list = screen.getByRole("list", { name: "Shapes in this version" });
  expect(list.children).toHaveLength(2);
  expect(list.textContent).toContain("rectangle “A long way across”");
  fireEvent.click(screen.getByRole("button", { name: /First/ }));
  await screen.findByRole("img", { name: /^The board on/ });
  expect(screen.queryByText(/A long way across/)).toBeNull();
  expect(screen.getByRole("button", { name: "Zoom in on preview" })).toBeTruthy();
});

it("keeps what came in before and while a version was being restored", async () => {
  // The board was once kept as it was when the history opened, and what others drew since was lost.
  const kept: string[][] = [];
  let arrive = () => {};
  const onRestore = vi.fn();
  const history = {
    list: async () => [version],
    load: async () => drawing("a"),
    keep: vi.fn(async (scene: Scene) => {
      kept.push(scene.elements.map(({ id }) => id));
      if (kept.length === 1) arrive();
      return version;
    }),
  };
  const view = (current: Scene) => (
    <VersionHistory
      history={history}
      current={current}
      readOnly={false}
      onRestore={onRestore}
      onClose={() => {}}
    />
  );
  const { rerender } = render(view(drawing("a", "b")));
  fireEvent.click(await screen.findByRole("button", { name: /First/ }));
  await screen.findByRole("img", { name: /^The board on/ });
  rerender(view(drawing("a", "b", "theirs")));
  arrive = () => rerender(view(drawing("a", "b", "theirs", "later")));
  await act(
    async () => void fireEvent.click(screen.getByRole("button", { name: "Restore this version" })),
  );
  await vi.waitFor(() => expect(onRestore).toHaveBeenCalledTimes(1));
  expect(kept).toEqual([
    ["a", "b", "theirs"],
    ["a", "b", "theirs", "later"],
  ]);
});

async function openVersion(keeping: (scene: Scene) => Promise<void>, latest?: () => Scene) {
  const onRestore = vi.fn();
  const onClose = vi.fn();
  const history = {
    list: async () => [version],
    load: async () => drawing("first"),
    keep: vi.fn(async (scene: Scene) => {
      await keeping(scene);
      return version;
    }),
  };
  const view = (current: Scene, readOnly = false) => (
    <VersionHistory
      {...{ current, readOnly, history, onRestore, onClose }}
      {...(latest && { latest })}
    />
  );
  const { rerender, unmount } = render(view(drawing("now")));
  fireEvent.click(await screen.findByRole("button", { name: /First/ }));
  await screen.findByRole("img", { name: /^The board on/ });
  return {
    onRestore,
    onClose,
    keep: history.keep,
    update: (current: Scene, readOnly?: boolean) => rerender(view(current, readOnly)),
    unmount,
    restore: () => fireEvent.click(screen.getByRole("button", { name: "Restore this version" })),
  };
}

it("restores only after the latest drawing has been kept, even while others are busy", async () => {
  let changes = 0;
  let current = drawing("now");
  const dialog = await openVersion(
    async () => {
      // Another tab's update can reach the writer before the next render.
      if (changes < 3) current = drawing(String(++changes));
    },
    () => current,
  );
  await act(async () => void dialog.restore());
  expect(dialog.keep).toHaveBeenCalledTimes(3);
  expect(dialog.onRestore).not.toHaveBeenCalled();
  expect(screen.getByRole("alert").textContent).toMatch(/still changing/i);
  await act(async () => void dialog.restore());
  expect(dialog.keep.mock.calls.at(-1)?.[0].elements[0]?.id).toBe("3");
  expect(dialog.onRestore).toHaveBeenCalledOnce();
});

it.each([
  "close",
  "leave",
  "choose another version",
  "lose edit access",
])("cancels a pending restore when I %s", async (choice) => {
  const waiting = Promise.withResolvers<void>();
  const dialog = await openVersion(() => waiting.promise);
  dialog.restore();
  expect(dialog.keep).toHaveBeenCalledOnce();
  if (choice === "close") {
    fireEvent.click(screen.getByRole("button", { name: "Close version history" }));
    expect(dialog.onClose).toHaveBeenCalledOnce();
  } else if (choice === "leave") dialog.unmount();
  else if (choice === "choose another version")
    fireEvent.click(screen.getByRole("button", { name: "Current version" }));
  else dialog.update(drawing("latest"), true);
  await act(async () => waiting.resolve());
  expect(dialog.onRestore).not.toHaveBeenCalled();
  expect(dialog.keep).toHaveBeenCalledOnce();
});

it("leaves the drawing and the selection in place when the pod cannot keep a copy", async () => {
  const dialog = await openVersion(async () => {
    throw new Error("Offline");
  });
  await act(async () => void dialog.restore());
  expect(dialog.onRestore).not.toHaveBeenCalled();
  expect(screen.getByRole("alert").textContent).toMatch(/nothing was restored/);
  expect(screen.getByRole("button", { name: /First/ }).getAttribute("aria-current")).toBe("true");
});

it("retries the list and the chosen version in place after reconnecting", async () => {
  const history = {
    list: vi.fn(async () => [version]).mockRejectedValueOnce(new Error()),
    load: vi.fn(async () => drawing("first")).mockRejectedValueOnce(new Error()),
    keep: vi.fn(),
  };
  render(
    <VersionHistory
      history={history}
      current={drawing("now")}
      readOnly={false}
      onClose={vi.fn()}
      onRestore={vi.fn()}
    />,
  );
  await screen.findByRole("alert");
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  fireEvent.click(await screen.findByRole("button", { name: /First/ }));
  await screen.findByRole("alert");
  expect(
    screen.getByRole("button", { name: "Restore this version" }).hasAttribute("disabled"),
  ).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  await screen.findByRole("img", { name: /^The board on/ });
  expect(screen.queryByRole("alert")).toBeNull();
  expect(history.list).toHaveBeenCalledTimes(2);
  expect(history.load).toHaveBeenCalledTimes(2);
});

it("keeps a new version name typed while the previous one is saving", async () => {
  const waiting = Promise.withResolvers<BoardVersion>();
  const history = { list: async () => [], load: vi.fn(), keep: vi.fn(() => waiting.promise) };
  render(
    <VersionHistory
      history={history}
      current={drawing("now")}
      readOnly={false}
      onClose={vi.fn()}
      onRestore={vi.fn()}
    />,
  );
  await screen.findByText(/^No earlier versions/);
  const field = screen.getByRole("textbox") as HTMLInputElement;
  fireEvent.change(field, { target: { value: "Sketch" } });
  fireEvent.click(screen.getByRole("button", { name: "Keep" }));
  expect(history.keep).toHaveBeenCalledOnce();
  fireEvent.change(field, { target: { value: "Review" } });
  await act(async () => waiting.resolve(version));
  expect(field.value).toBe("Review");
});
