// AUTHORED-BY Claude Opus 5.5
// Review L6: StrictMode must not leave a second, undisposed provider-owned account manager.
import type { AccountManager } from "@jeswr/pod-auth/accounts";
import { act, createElement, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { createFakeSuite } from "../testing.js";
import { SuiteSdkProvider } from "./provider.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const created = vi.hoisted(() => ({ managers: [] as { disposed: number }[] }));

vi.mock("@jeswr/pod-auth/accounts", async (original) => {
  const actual = await original<typeof import("@jeswr/pod-auth/accounts")>();
  return {
    ...actual,
    createAccountManager: (): AccountManager => {
      const record = { disposed: 0 };
      created.managers.push(record);
      const manager = createFakeSuite({ signedIn: [] }).manager;
      return {
        ...manager,
        dispose: () => {
          record.disposed++;
          manager.dispose();
        },
      };
    },
  };
});

it("creates one owned manager under StrictMode and disposes it on unmount", async () => {
  const root = createRoot(document.createElement("div"));
  await act(async () =>
    root.render(
      createElement(
        StrictMode,
        null,
        createElement(SuiteSdkProvider, {
          clientId: "https://app.example/id",
          redirectUri: "https://app.example/callback",
          ui: { getWebId: async () => "https://alice.example/profile/card#me" },
        }),
      ),
    ),
  );
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
  expect(created.managers).toHaveLength(1);
  expect(created.managers[0]?.disposed).toBe(0);
  await act(async () => root.unmount());
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
  expect(created.managers.map((record) => record.disposed)).toEqual([1]);
});
