// AUTHORED-BY GPT-6.3 Astra
import { beforeEach, expect, it, vi } from "vitest";
import { act, h, mount } from "../drive-ui-dom";

const source = vi.hoisted(() => ({
  session: { webId: "https://account.test/#me", storageUrl: "https://pod.test/", mode: "demo" },
  decks: [{ url: "a" }, { url: "b" }],
  device: vi.fn(() => localStorage),
  message: vi.fn(),
  ended: false,
}));
vi.mock("../../src/apps/slides/state/slides-context", () => ({ useSlides: () => source }));
vi.mock("@jeswr/suite-ui", () => ({ toast: { error: source.message } }));
vi.mock("@/lib/session/device-storage", () => ({ deviceWritesEnded: () => source.ended }));

import { useDeckStars } from "../../src/apps/slides/components/use-deck-stars";

let current: ReturnType<typeof useDeckStars>;
function Reader({ only }: { only?: string }) {
  current = useDeckStars(only);
  return h("output", {}, [...current.starred].join(","));
}
beforeEach(() => {
  localStorage.clear();
  source.device.mockReset();
  source.message.mockReset();
  source.ended = false;
});
it("keeps stars for different decks apart across tabs and account switches", async () => {
  const { host, render } = await mount(h(Reader, {}));
  await act(() => current.toggle("a"));
  expect(host.textContent).toBe("a");
  const first = localStorage.key(0) as string;
  expect(first).toContain("solid-slides:starred:");
  const second = first.replace('"a"]', '"b"]');
  localStorage.setItem(second, "1");
  await act(() => window.dispatchEvent(new window.StorageEvent("storage", { key: second })));
  expect(host.textContent).toBe("a,b");
  await act(() => current.toggle("b"));
  expect(localStorage.getItem(second)).toBeNull();
  const origin = source.session;
  source.session = { ...origin, webId: "other" };
  await render(h(Reader, { only: "a" }));
  expect(host.textContent).toBe("");
  source.session = origin;
  await render(h(Reader, { only: "a" }));
  expect(host.textContent).toBe("a");
  localStorage.clear();
  await act(() => window.dispatchEvent(new window.StorageEvent("storage", { key: null })));
  expect(host.textContent).toBe("");
});
it("only marks a star when it can be saved for this account", async () => {
  source.device.mockImplementation(() => {
    throw new Error("full");
  });
  const { host } = await mount(h(Reader, {}));
  await act(() => current.toggle("a"));
  expect(host.textContent).toBe("");
  expect(source.message).toHaveBeenCalledOnce();
  source.ended = true;
  source.device.mockReset();
  await act(() => current.toggle("b"));
  expect(source.device).not.toHaveBeenCalled();
  expect(localStorage.length).toBe(0);
});
