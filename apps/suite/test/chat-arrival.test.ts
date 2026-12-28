// AUTHORED-BY Claude Opus 5.6
import { expect, it } from "vitest";
import { useArrival, useArrivals } from "../src/apps/chat/components/arrival";
import { h, mount } from "./drive-ui-dom";

function Page({ path, ready }: { path: string; ready: boolean }) {
  useArrival(path, ready, (from) =>
    document.querySelector<HTMLElement>(`[data-for="${path}"][data-from="${from}"]`),
  );
  return h("div", null, [
    h("button", { key: 1, type: "button", "data-for": "/chat/r/a", "data-from": "/chat" }),
    h("button", { key: 2, type: "button", "data-for": "/chat", "data-from": "/chat/r/a" }),
    h("button", { key: 3, type: "button", id: "kept" }),
  ]);
}
function App({ path, ready = true }: { path: string; ready?: boolean }) {
  useArrivals(path);
  return h(Page, { path, ready });
}
const at = () => (document.activeElement as HTMLElement).dataset.for;
const blur = () => (document.activeElement as HTMLElement).blur();

// On a phone the list and a conversation replace each other, and the focus was lost each time.
it("puts the keyboard on what was opened, and back where it came from", async () => {
  const view = await mount(h(App, { path: "/chat" }));
  // The page someone starts at begins at its top, like any page.
  expect(document.activeElement).toBe(document.body);
  await view.render(h(App, { path: "/chat/r/a", ready: false }));
  expect(document.activeElement).toBe(document.body);
  await view.render(h(App, { path: "/chat/r/a" }));
  expect(at()).toBe("/chat/r/a");
  blur();
  await view.render(h(App, { path: "/chat" }));
  expect(at()).toBe("/chat");
  // A focus that is still somewhere stays there.
  document.getElementById("kept")?.focus();
  await view.render(h(App, { path: "/chat/r/a" }));
  expect(document.activeElement?.id).toBe("kept");
  blur();
  await view.unmount();
});
