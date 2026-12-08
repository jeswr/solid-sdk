// AUTHORED-BY Claude Opus 5.5
import "./drive-ui-dom";
import { existsSync } from "node:fs";
import { expect, it, vi } from "vitest";
import {
  AccountMenuFixture,
  type FixtureAccountsState,
  fixtureAccounts,
  fixtureAccountsValue,
} from "../src/app/dev/components/account-menu/fixtures";
import { fixtureNames, standaloneFixtures } from "../src/app/dev/components/fixture-names";
import {
  PresenceAvatarsFixture,
  presenceCrowd,
} from "../src/app/dev/components/presence-avatars/fixtures";
import { act, click, h, mount } from "./drive-ui-dom";

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/dev/components/account-menu",
  useRouter: () => router,
}));

it("gives each standalone fixture a route folder, outside the screenshot-iterated names", () => {
  for (const { name } of standaloneFixtures) {
    expect(existsSync(new URL(`../src/app/dev/components/${name}/page.tsx`, import.meta.url))).toBe(
      true,
    );
    expect(fixtureNames as readonly string[]).not.toContain(name);
  }
});

it("switches and signs out within the in-memory accounts context", async () => {
  let state: FixtureAccountsState = { activeId: "fixture-avery", accounts: fixtureAccounts };
  const update = (next: (current: FixtureAccountsState) => FixtureAccountsState) => {
    state = next(state);
  };
  expect(fixtureAccountsValue(state, update).active?.name).toBe("Avery Reed");
  fixtureAccountsValue(state, update).switchTo("fixture-robin");
  expect(fixtureAccountsValue(state, update).active?.name).toBe("Robin Fern");
  fixtureAccountsValue(state, update).switchTo("unknown");
  expect(state.activeId).toBe("fixture-robin");
  await fixtureAccountsValue(state, update).signOut();
  const after = fixtureAccountsValue(state, update);
  expect(after.active?.name).toBe("Avery Reed");
  expect(after.accounts).toHaveLength(1);
  await after.signOutAll();
  expect(fixtureAccountsValue(state, update)).toMatchObject({
    status: "signed-out",
    active: null,
  });
  await expect(after.add({ issuer: "https://login.example/" })).rejects.toThrow();
});

it("renders the real account menu for two accounts with one active", async () => {
  // The harness's window is not the Node global; the menu reads the current route from it.
  Object.defineProperty(globalThis, "location", { value: window.location, configurable: true });
  const view = await mount(h(AccountMenuFixture));
  const trigger = [...document.querySelectorAll("button")].find((button) =>
    button.textContent?.includes("Avery Reed"),
  );
  expect(trigger).toBeDefined();
  await click(trigger as HTMLButtonElement);
  const menu = document.body.textContent ?? "";
  expect(menu).toContain("Robin Fern");
  expect(menu).toContain("storage.example");
  const other = [...document.querySelectorAll("button")].find((button) =>
    button.textContent?.includes("Robin Fern"),
  );
  await click(other as HTMLButtonElement);
  await act(async () => {});
  expect(document.querySelector("main > p")?.textContent).toContain("Robin Fern is active");
  await view.unmount();
  Reflect.deleteProperty(globalThis, "location");
});

it("shows viewing, editing and overflow presence in both densities", async () => {
  const view = await mount(h(PresenceAvatarsFixture));
  const lists = [...document.querySelectorAll("ul.suite-presence")];
  // Two examples × two sizes × two densities.
  expect(lists).toHaveLength(8);
  const items = [...document.querySelectorAll(".suite-presence-item")];
  expect(items.some((item) => item.getAttribute("data-activity") === "viewing")).toBe(true);
  expect(items.some((item) => item.getAttribute("data-activity") === "editing")).toBe(true);
  const overflow = document.querySelector(".suite-presence-overflow");
  expect(overflow?.textContent).toContain(`+${presenceCrowd.length - 3}`);
  expect(overflow?.textContent).toContain("Jo Lindqvist");
  expect(lists[2]?.getAttribute("aria-label")).toBe("6 people here");
  await view.unmount();
});
