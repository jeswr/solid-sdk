// AUTHORED-BY Claude Opus 5.6
import { expect, it, vi } from "vitest";
import { h, mount } from "./drive-ui-dom";

const fixture = vi.hoisted(() => ({
  status: "loading",
  signingOut: false,
  signInDemo: vi.fn(async () => {}),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn() }) }));
vi.mock("../src/shell/environment", () => ({
  useSuiteEnvironment: () => ({ NEXT_PUBLIC_SUITE_DEMO: true }),
}));
vi.mock("../src/shell/session/accounts-context", () => ({ useAccounts: () => fixture }));

import { DemoButton } from "../src/shell/public/demo-button";

it("offers the demo only once the accounts on this device are known", async () => {
  const view = await mount(h(DemoButton));
  const button = view.host.querySelector("button");
  expect(button?.disabled).toBe(true);
  fixture.status = "signed-out";
  await view.render(h(DemoButton));
  expect(button?.disabled).toBe(false);
  // Nor while a sign-out finishes: starting it would fail.
  fixture.signingOut = true;
  await view.render(h(DemoButton));
  expect(button?.disabled).toBe(true);
});
