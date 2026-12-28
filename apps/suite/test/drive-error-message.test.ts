// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
import { expect, it } from "vitest";
import { DriveError } from "../src/apps/drive/lib/client/client";
import { BoardFilesKeptError } from "../src/apps/drive/lib/operations/operations";
import { errorMessage } from "../src/apps/drive/state/ui";

it("names the file Drive kept and where to find its board", () => {
  const error = new BoardFilesKeptError("https://pod.example/whiteboards/plan.excalidraw");
  expect(errorMessage(error)).toBe("Couldn't confirm “plan.excalidraw”. The board stays in Trash.");
});

it("says a full pod is full, not that the storage didn't respond", () => {
  const failed = (status: number) =>
    errorMessage(
      new DriveError("failed", status, "https://pod.example/drive/"),
      "The storage didn't respond.",
    );
  expect(failed(507)).toMatch(/^Your pod is full\./u);
  expect(failed(503)).toBe("The storage didn't respond.");
});
