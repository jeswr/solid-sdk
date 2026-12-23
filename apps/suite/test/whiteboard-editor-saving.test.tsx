// AUTHORED-BY Claude Opus 5.6
import { createRequire } from "node:module";
import { addElement, emptyScene, rectangle } from "@jeswr/excalidraw-scene";
import { afterEach, expect, it, vi } from "vitest";
import "./drive-ui-dom";
import { BoardEditor } from "../src/apps/whiteboard/components/editor";
import type { Board, BoardAccess } from "../src/apps/whiteboard/lib/repository";

const { cleanup, render } = createRequire(
  new URL("../../../packages/suite-ui/package.json", import.meta.url),
)(
  "@testing-library/react",
) as typeof import("../../../packages/suite-ui/node_modules/@testing-library/react");
afterEach(cleanup);

const board = {
  id: "https://pod.example/whiteboards/plan.ttl",
  title: "Plan",
  descriptor: "https://pod.example/whiteboards/plan.ttl",
  scene: addElement(emptyScene(), rectangle(0, 0, 10, 10)),
} as unknown as Board;

it("saves a draft once, not again each time saving changes the draft's state", async () => {
  const save = vi.fn(async (saved: Board, scene: Board["scene"]) => ({ ...saved, scene }));
  const editor = (hasDraft: boolean) => (
    <BoardEditor
      board={board}
      repository={{ save } as unknown as BoardAccess}
      onBack={() => {}}
      onChange={() => {}}
      retain={() => {}}
      onCopy={() => {}}
      hasDraft={hasDraft}
    />
  );
  const { rerender } = render(editor(true));
  await vi.waitFor(() => expect(save).toHaveBeenCalledTimes(1), { timeout: 3000 });
  // The app reports the board as saved, then as a draft, as each save settles.
  for (const hasDraft of [false, true, false]) rerender(editor(hasDraft));
  await new Promise((resolve) => setTimeout(resolve, 1000));
  expect(save).toHaveBeenCalledTimes(1);
});
