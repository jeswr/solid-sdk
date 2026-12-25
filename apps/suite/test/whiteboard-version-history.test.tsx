// AUTHORED-BY Claude Opus 5.6
// Others may draw on a board while its version history is open.
import { createRequire } from "node:module";
import { emptyScene, rectangle, type Scene } from "@jeswr/excalidraw-scene";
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
