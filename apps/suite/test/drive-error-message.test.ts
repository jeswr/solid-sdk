// AUTHORED-BY Claude Opus 5.6
import { expect, it } from "vitest";
import { DriveError } from "../src/apps/drive/lib/client/client";
import { errorMessage } from "../src/apps/drive/state/ui";

it("says a full pod is full, not that the storage didn't respond", () => {
  const failed = (status: number) =>
    errorMessage(
      new DriveError("failed", status, "https://pod.example/drive/"),
      "The storage didn't respond.",
    );
  expect(failed(507)).toMatch(/^Your pod is full\./u);
  expect(failed(503)).toBe("The storage didn't respond.");
});
