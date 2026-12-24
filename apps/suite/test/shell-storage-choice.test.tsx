// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
import { ar, type Locale } from "@jeswr/suite-i18n";
import { I18nProvider } from "@jeswr/suite-i18n/react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ usePathname: () => "/signin" }));
vi.mock("../src/shell/session/demo-backend", () => ({
  DemoBackend: vi.fn(),
  demoAccount: { id: "demo" },
}));

import { AccountsProvider, useAccounts } from "../src/shell/session/accounts-provider";
import { StorageChoiceDialog, storageLabel } from "../src/shell/session/storage-choice-dialog";
import type { SessionBackend, SuiteAccount } from "../src/shell/session/types";

const webId = "https://id.example/robin#me";
const storages = ["https://pod.example/robin/", "https://files.example/"];
let accounts: ReturnType<typeof useAccounts>;
function Probe() {
  accounts = useAccounts();
  return null;
}
/** A backend whose WebID always names two storages. */
function backend(signal: AbortSignal): SessionBackend {
  return {
    kind: "solid",
    restore: async () => null,
    signIn: async (_hint, options) => {
      const storageUrl = await options?.chooseStorage?.({ webId, storages }, signal);
      if (!storageUrl) throw new Error("declined");
      return { id: `solid:${webId}`, kind: "solid", name: "Robin", webId, storageUrl };
    },
    signOut: async () => {},
    fetchFor: () => fetch,
    onExpired: () => () => {},
  };
}
const open = (signal = new AbortController().signal, locale: Locale = "en") =>
  render(
    <AccountsProvider backends={[backend(signal)]}>
      <I18nProvider locale={locale}>
        <Probe />
        <StorageChoiceDialog />
      </I18nProvider>
    </AccountsProvider>,
  );
const dialog = () => screen.queryByRole("alertdialog");
const press = (name: string) =>
  act(async () => void fireEvent.click(screen.getByRole("button", { name })));
/** Starts a sign-in and settles to its account or error message. */
async function start() {
  let result!: Promise<SuiteAccount | string>;
  await act(async () => {
    result = accounts.signIn({ webId }).catch((error: Error) => error.message);
  });
  return { result: () => result };
}

beforeEach(() => localStorage.clear());
afterEach(cleanup);

describe("choosing among a WebID's storages", () => {
  it("lists every storage in the profile's order and signs in to the one pressed", async () => {
    open();
    expect(dialog()).toBeNull();
    const signIn = await start();
    expect(screen.getAllByRole("button").map((button) => button.textContent)).toEqual([
      "pod.example/robin",
      "files.example",
      "Cancel",
    ]);
    await press("files.example");
    expect(await signIn.result()).toMatchObject({ storageUrl: storages[1] });
    expect(dialog()).toBeNull();
    expect(accounts.active?.storageUrl).toBe(storages[1]);
  });

  it("cancels the sign-in from the button or with Escape", async () => {
    open();
    const first = await start();
    await press("Cancel");
    expect(await first.result()).toBe("declined");
    const second = await start();
    await act(async () => void fireEvent.keyDown(document.body, { key: "Escape" }));
    expect(await second.result()).toBe("declined");
    expect(dialog()).toBeNull();
  });

  it("moves focus into the question", async () => {
    // Focus used to stay on the page behind, which is hidden from assistive technology.
    open();
    await start();
    expect(document.activeElement?.textContent).toBe("Cancel");
  });

  it("closes when the sign-in itself is cancelled", async () => {
    const attempt = new AbortController();
    open(attempt.signal);
    const signIn = await start();
    expect(dialog()).not.toBeNull();
    await act(async () => attempt.abort());
    expect(await signIn.result()).toBe("declined");
    expect(dialog()).toBeNull();
  });

  it("asks in the person's language", async () => {
    open(undefined, "ar");
    await start();
    expect(dialog()?.textContent).toContain(ar.signin?.storage?.title ?? "missing");
  });

  it("names a storage by its host and folder", () => {
    expect(storageLabel("https://pod.example:8443/caf%C3%A9/data/")).toBe(
      "pod.example:8443/café/data",
    );
    expect(storageLabel("https://pod.example/%FF/")).toBe("pod.example/%FF");
  });
});
