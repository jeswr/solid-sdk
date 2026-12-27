// AUTHORED-BY Claude Opus 5.6
import type { ReactNode } from "react";
import { expect, it, vi } from "vitest";
import { h, mount } from "../drive-ui-dom";

const fixture = vi.hoisted(() => ({
  store: { add: vi.fn(() => "https://pod.example/slides/new.ttl") },
}));
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(window.location.search),
}));
vi.mock("@/shell/app-frame", () => ({
  AppHeading: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("../../src/apps/slides/state/slides-context", () => ({
  useSlides: () => ({
    decks: [],
    broken: [],
    refused: [],
    store: fixture.store,
    repository: { isOwn: () => true },
    session: { webId: "https://pod.example/#me" },
    sharedKey: "shared",
    device: undefined,
  }),
}));

import { DeckLibrary } from "../../src/apps/slides/components/deck-library";

it("starts a presentation when asked to by the palette or the launcher, once", async () => {
  const onOpen = vi.fn();
  window.history.replaceState(null, "", "/slides");
  const view = await mount(h(DeckLibrary, { onOpen }));
  expect(onOpen).not.toHaveBeenCalled();
  // Also with the list already open.
  window.history.replaceState(null, "", "/slides?create=presentation");
  await view.render(h(DeckLibrary, { onOpen }));
  expect(onOpen.mock.calls).toEqual([["https://pod.example/slides/new.ttl"]]);
  expect(window.location.search).toBe("");
  await view.unmount();
  const again = await mount(h(DeckLibrary, { onOpen }));
  expect(onOpen).toHaveBeenCalledTimes(1);
  expect(fixture.store.add).toHaveBeenCalledOnce();
  await again.unmount();
});
