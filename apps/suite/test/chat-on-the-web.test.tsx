// AUTHORED-BY Claude Opus 5.6
import "./drive-ui-dom";
import type { ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { ChatOnTheWeb } from "../src/shell/phone/chat-on-the-web";
import { h, mount } from "./drive-ui-dom";

const active = vi.hoisted(() => ({ kind: "solid" }));
vi.mock("../src/shell/session/accounts-provider", () => ({ useAccounts: () => ({ active }) }));
vi.mock("../src/shell/suite-shell", () => ({
  SuiteShell: ({ children }: { children: ReactNode }) => children,
}));
afterEach(() => window.history.replaceState(null, "", "/"));

it("opens the same conversation on the web", async () => {
  active.kind = "solid";
  window.history.replaceState(null, "", "/chat/r/abc/?message=m1");
  const { host } = await mount(h(ChatOnTheWeb));
  expect(host.querySelector("a")?.href).toBe(
    "https://solid-suite.vercel.app/chat/r/abc/?message=m1",
  );
});

it("offers no link from the demo pod, which is only on this phone", async () => {
  active.kind = "demo";
  const { host } = await mount(h(ChatOnTheWeb));
  expect(host.textContent).toContain("Chat is on the web");
  expect(host.querySelector("a")).toBeNull();
});
