// AUTHORED-BY Claude Opus 5.6
import { afterEach, expect, it, vi } from "vitest";
import { act, click, h, mount } from "./drive-ui-dom";

vi.mock("@/lib/refs", async () => import("../src/lib/refs"));
vi.mock("next/navigation", () => ({
  usePathname: () => "/chat",
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

import { toast } from "@jeswr/suite-ui";
import { MessageText } from "../src/apps/chat/components/message-text";

afterEach(() => vi.restoreAllMocks());
const size = async (text: string) =>
  (await mount(h(MessageText, { text }))).host
    .querySelector(".chat-message-text")
    ?.getAttribute("data-emoji");

it.each([
  ["🎉", "1"],
  [" 👍🏿 ❤️ ", "2"],
  ["👨‍👩‍👧🇬🇧1️⃣", "3"],
  [":tada:", "1"],
  ["🎉🎉🎉🎉", null],
  ["🎉!", null],
  ["12", null],
  ["**🎉**", null],
  ["🎉\n\n🎉", null],
  ["> 🎉", null],
])("shows a message of one to three emoji large, and no other: %s", async (text, count) => {
  expect(await size(text)).toBe(count);
});

const long = Array.from({ length: 40 }, (_, index) => `Line ${index}`).join("\n\n");
/** jsdom lays nothing out: what the browser would measure. */
function tall(scroll: number, client: number) {
  vi.spyOn(window.HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(scroll);
  vi.spyOn(window.HTMLElement.prototype, "clientHeight", "get").mockReturnValue(client);
}

it("cuts a long message with Read more, and shows all of it and less again", async () => {
  tall(900, 480);
  const { host } = await mount(h(MessageText, { text: long }));
  const box = host.querySelector(".chat-long") as HTMLElement;
  const toggle = box.querySelector("button") as HTMLButtonElement;
  expect(toggle.textContent).toBe("Read more");
  expect(toggle.getAttribute("aria-expanded")).toBe("false");
  // The whole text is there for a screen reader, and for copying.
  expect(box.textContent).toContain("Line 39");
  toggle.focus();
  await click(toggle);
  expect(box.hasAttribute("data-open")).toBe(true);
  expect(toggle.textContent).toBe("Show less");
  // The same button, so the keyboard stays on it.
  expect(document.activeElement).toBe(toggle);
  await click(toggle);
  expect(box.hasAttribute("data-open")).toBe(false);
  expect(toggle.textContent).toBe("Read more");
});

it("offers no Read more where everything fits", async () => {
  tall(480, 480);
  const { host } = await mount(h(MessageText, { text: long }));
  expect(host.querySelector("button")).toBeNull();
  expect((await mount(h(MessageText, { text: "Short" }))).host.querySelector(".chat-long")).toBe(
    null,
  );
});

it("opens when the keyboard reaches a link past the cut, and not for one in view", async () => {
  tall(900, 480);
  const { host } = await mount(
    h(MessageText, { text: `https://a.example/\n\n${long}\n\nhttps://b.example/` }),
  );
  const [first, last] = [...host.querySelectorAll("a")];
  const at = (bottom: number) => () => ({ bottom }) as DOMRect;
  (host.querySelector(".chat-long-text") as HTMLElement).getBoundingClientRect = at(480);
  (first as HTMLElement).getBoundingClientRect = at(20);
  (last as HTMLElement).getBoundingClientRect = at(890);
  await act(() => first?.focus());
  expect(host.querySelector(".chat-long[data-open]")).toBeNull();
  await act(() => last?.focus());
  expect(host.querySelector(".chat-long[data-open]")).not.toBeNull();
  expect(document.activeElement).toBe(last);
});

it("copies a block of code as written", async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
  const success = vi.spyOn(toast, "success");
  const error = vi.spyOn(toast, "error");
  const { host } = await mount(h(MessageText, { text: "```\nconst a = `1`;\n  b();\n```" }));
  const copy = host.querySelector('[aria-label="Copy code"]') as Element;
  await click(copy);
  expect(writeText).toHaveBeenCalledWith("const a = `1`;\n  b();");
  await vi.waitFor(() => expect(success).toHaveBeenCalledWith("Code copied"));
  writeText.mockRejectedValue(new Error("denied"));
  await click(copy);
  await vi.waitFor(() => expect(error).toHaveBeenCalledWith("Couldn't copy the code"));
});

it("opens web addresses in a new tab that knows nothing of this one", async () => {
  const { host } = await mount(h(MessageText, { text: "See https://example.org/a?b=c." }));
  const link = host.querySelector("a") as HTMLAnchorElement;
  expect([link.href, link.target, link.rel]).toEqual([
    "https://example.org/a?b=c",
    "_blank",
    "noopener noreferrer nofollow",
  ]);
});
