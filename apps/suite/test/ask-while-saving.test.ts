// AUTHORED-BY Claude Opus 5.6
import "./drive-ui-dom";

import { expect, it } from "vitest";
import { askWhileSaving } from "../src/lib/ask-while-saving";

const asks = () => !window.dispatchEvent(new Event("beforeunload", { cancelable: true }));

it("asks until every opening of an app has saved its changes", () => {
  const [first, second] = [askWhileSaving(), askWhileSaving()];
  expect(asks()).toBe(false);
  first(true);
  second(true);
  expect(asks()).toBe(true);
  second(false);
  expect(asks()).toBe(true);
  first(false);
  expect(asks()).toBe(false);
});
