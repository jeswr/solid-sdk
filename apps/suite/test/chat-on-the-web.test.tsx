// AUTHORED-BY Claude Opus 5.6
import "./drive-ui-dom";
import type { ReactNode } from "react";
import { expect, it, vi } from "vitest";
import { ChatOnTheWeb } from "../src/shell/phone/chat-on-the-web";
import { h, mount } from "./drive-ui-dom";

const active = vi.hoisted(() => ({ kind: "solid" }));
const address = vi.hoisted(() => ({ path: "/chat", query: "" }));
vi.mock("next/navigation", () => ({
  usePathname: () => address.path,
  useSearchParams: () => new URLSearchParams(address.query),
}));
vi.mock("../src/shell/session/accounts-provider", () => ({ useAccounts: () => ({ active }) }));
vi.mock("../src/shell/suite-shell", () => ({
  SuiteShell: ({ children }: { children: ReactNode }) => children,
}));

it("opens the same conversation on the web, and follows the address to the next one", async () => {
  active.kind = "solid";
  Object.assign(address, { path: "/chat/r/abc/", query: "message=m1" });
  const { host, render } = await mount(h(ChatOnTheWeb));
  const link = () => host.querySelector("a")?.href;
  expect(link()).toBe("https://solid-suite.vercel.app/chat/r/abc/?message=m1");
  Object.assign(address, { path: "/chat/r/def/", query: "" });
  await render(h(ChatOnTheWeb));
  expect(link()).toBe("https://solid-suite.vercel.app/chat/r/def/");
});

it("offers no link from the demo pod, which is only on this phone", async () => {
  active.kind = "demo";
  const { host } = await mount(h(ChatOnTheWeb));
  expect(host.textContent).toContain("Chat is on the web");
  expect(host.querySelector("a")).toBeNull();
});
