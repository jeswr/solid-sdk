// @vitest-environment jsdom
// AUTHORED-BY Claude Opus 5.6
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vitest";
import { useTopOnChange } from "../src/apps/bookmarks/components/use-top-on-change";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const List = ({ shown }: { shown: string }) => {
  useTopOnChange(shown);
  return null;
};

it("starts a changed list at its top, and leaves the place alone otherwise", async () => {
  const page = document.body.appendChild(document.createElement("main"));
  page.id = "main-content";
  const root = createRoot(document.createElement("div"));
  const show = (shown: string) => act(async () => root.render(<List shown={shown} />));
  page.scrollTop = 900;
  await show("");
  await show("");
  expect(page.scrollTop).toBe(900);
  await show("bread");
  expect(page.scrollTop).toBe(0);
  page.remove();
  await show("rolls");
  await act(async () => root.unmount());
});
