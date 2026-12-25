// AUTHORED-BY Claude Opus 5.6
import { expect, it } from "vitest";
import { readFailure, readFailureText } from "../src/shell/lib/read-failure";

it("tells a refusal from a storage that doesn't answer", () => {
  const refused = new Error("read", { cause: Object.assign(new Error(), { status: 403 }) });
  expect(readFailure(refused)).toBe("forbidden");
  expect(readFailureText(refused)).toBe("You don't have access to this");
  for (const error of [
    Object.assign(new Error(), { status: 500 }),
    new TypeError("fetch"),
    "text",
  ]) {
    expect(readFailure(error)).toBe("unreachable");
    expect(readFailureText(error)).toBe("Can't reach your storage");
  }
});
