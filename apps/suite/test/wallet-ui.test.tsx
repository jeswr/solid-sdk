// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
import { type WalletRecord, WalletUnsupportedError } from "@jeswr/solid-wallet";
import { Toaster } from "@jeswr/suite-ui";
import { act, useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ItemDetail } from "@/apps/wallet/components/item-detail";
import { ItemForm } from "@/apps/wallet/components/item-form";
import { WalletHome } from "@/apps/wallet/components/wallet-home";
import { CARD_TYPES } from "@/apps/wallet/lib/card-types";
import { createWalletState, type WalletState } from "@/apps/wallet/state/wallet-state";
import { leavingNeedsWarning } from "@/shell/lib/leave-warning";

let state: WalletState;
// One object for the whole test, as the real provider gives: a new one starts a new check.
const session = { mode: "demo" };
vi.mock("next/navigation", () => {
  const subscribe = (listener: () => void) => {
    window.addEventListener("popstate", listener);
    return () => window.removeEventListener("popstate", listener);
  };
  return {
    usePathname: () => "/wallet",
    useRouter: () => ({ push: vi.fn() }),
    useSearchParams: () =>
      new URLSearchParams(useSyncExternalStore(subscribe, () => window.location.search)),
  };
});
vi.mock("@/apps/wallet/state/wallet-context", () => ({
  useWallet: () => ({
    state,
    session,
    snapshot: useSyncExternalStore(state.subscribe, state.getSnapshot),
  }),
}));
vi.mock("@/shell/sync/connection-state", () => ({ useConnectionState: () => "online" }));
vi.mock("@/shell/app-frame", () => ({
  AppHeading: ({ children }: { children: React.ReactNode }) => <h1>{children}</h1>,
}));
const item: WalletRecord = {
  url: "https://pod.example/wallet/one.ttl",
  etag: '"v1"',
  name: "Unverified credential",
  kind: "verifiable-credential",
  credential: "https://pod.example/wallet/credentials/one.json",
  created: new Date("2026-11-11"),
  modified: new Date("2026-11-11"),
  expires: new Date("2099-01-01"),
};
const passport: WalletRecord = {
  url: "https://pod.example/wallet/two.ttl",
  etag: '"v1"',
  name: "Alice's passport",
  kind: "passport",
  identifier: "DEMO-P000042",
  created: new Date("2026-11-11"),
  modified: new Date("2026-11-11"),
  expires: new Date("2099-01-01"),
};
/**
 * Next tells its hooks about a changed address; here that is a popstate. Like Next, it adds its own
 * mark to the entry, and says nothing about an entry that arrives with the mark already on it.
 */
const nextsMark = "__NA";
const pushState = window.history.pushState.bind(window.history);
const replaceState = window.history.replaceState.bind(window.history);
window.history.pushState = (state, ...rest) => {
  pushState({ ...state, [nextsMark]: true }, ...rest);
  if (state?.[nextsMark]) return;
  window.dispatchEvent(new PopStateEvent("popstate"));
};
window.history.replaceState = (state, ...rest) => {
  replaceState({ ...state, [nextsMark]: true }, ...rest);
  if (state?.[nextsMark]) return;
  window.dispatchEvent(new PopStateEvent("popstate"));
};
const button = (name: string) => {
  const found = [...document.querySelectorAll("button")].find(
    (element) => (element.getAttribute("aria-label") ?? element.textContent?.trim()) === name,
  );
  if (!found) throw new Error(`No button called ${name}`);
  return found;
};
const press = (name: string) => act(async () => button(name).click());
/** The suite's message at the edge of the screen comes a moment later. */
const says = (text: string) =>
  vi.waitFor(async () => {
    await act(async () => {});
    expect(document.body.textContent).toContain(text);
  });
const field = (label: string) => {
  const found = [...document.querySelectorAll("label")].find(
    (element) => element.textContent?.trim() === label,
  );
  return document.getElementById(found?.htmlFor ?? "") as HTMLInputElement;
};
const fill = (label: string, value: string) =>
  act(async () => {
    const input = field(label);
    const prototype =
      input instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement.prototype
        : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(prototype, "value")?.set?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
const Page = () => (
  <>
    <WalletHome />
    <Toaster />
  </>
);
let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
// jsdom has no layout, so it leaves this out.
const scrolled = vi.fn();
beforeEach(async () => {
  HTMLElement.prototype.scrollIntoView = scrolled;
  window.matchMedia ??= ((media: string) => ({
    media,
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  })) as unknown as typeof window.matchMedia;
  scrolled.mockClear();
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  replaceState(null, "", "/wallet");
  state = createWalletState(
    {
      list: vi.fn(async () => [item]),
      remove: vi.fn(async () => {}),
      credential: vi.fn(async () => {
        throw new Error("The credential could not be loaded.");
      }),
    } as unknown as WalletState["repository"],
    vi.fn(),
  );
  await state.refresh();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  state.dispose();
  container.remove();
});
it("claims nothing about a credential in the list until it has been checked", async () => {
  await act(async () => root.render(<WalletHome />));
  const card = () => container.querySelector("article")?.textContent?.replace(item.name, "");
  expect(card()).toContain("Open to check");
  expect(card()).not.toMatch(/valid|verified|signature|expires/i);
  await press(item.name);
  const dialog =
    document.querySelector('[role="dialog"]')?.textContent?.replaceAll(item.name, "") ?? "";
  // Its file could not be read, so the answer is that there is no answer.
  expect(dialog).toContain("Couldn't check this credential");
  expect(dialog).not.toMatch(/signed by its issuer|verified/i);
  expect(card()).toContain("Couldn't be checked");
});
it("bounds credential name and pasted JSON inputs", async () => {
  const type = CARD_TYPES.find(({ id }) => id === "credential");
  await act(async () => root.render(<ItemForm type={type} close={vi.fn()} />));
  expect(document.querySelector<HTMLInputElement>('input[id$="-vc-name"]')?.maxLength).toBe(1000);
  expect(document.querySelector<HTMLTextAreaElement>('textarea[id$="-json"]')?.maxLength).toBe(
    262_144,
  );
});
it("offers keyboard undo while preserving undo inside text fields", async () => {
  await act(async () => root.render(<Page />));
  await press(item.name);
  await press("Delete");
  await says(`Deleted “${item.name}”`);
  const field = document.createElement("input");
  container.append(field);
  await act(async () =>
    field.dispatchEvent(new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true })),
  );
  expect(state.getSnapshot().items).toEqual([]);
  await act(async () =>
    document.dispatchEvent(
      new KeyboardEvent("keydown", { key: "z", metaKey: true, bubbles: true, cancelable: true }),
    ),
  );
  expect(state.getSnapshot().items).toEqual([item]);
  // Nothing left to undo, so nothing offers it.
  await vi.waitFor(() => expect(document.body.textContent).not.toContain("Deleted “"));
});
it("undoes a delete from the suite's own message", async () => {
  await act(async () => root.render(<Page />));
  await press(item.name);
  await press("Delete");
  await says(`Deleted “${item.name}”`);
  await press("Undo");
  expect(state.getSnapshot().items).toEqual([item]);
  expect(document.querySelectorAll("article")).toHaveLength(1);
});
it("shows what the header's search asked for, also behind an open card", async () => {
  vi.mocked(state.repository.list).mockResolvedValueOnce([item, passport]);
  await state.refresh();
  window.history.replaceState(null, "", "/wallet?q=p000042");
  await act(async () => root.render(<WalletHome />));
  expect(container.querySelector('input[type="search"]')).toBeNull();
  expect(container.querySelectorAll("article")).toHaveLength(1);
  expect(container.textContent).toContain("Results for “p000042”");
  await press(passport.name);
  expect(new URLSearchParams(window.location.search).get("q")).toBe("p000042");
  expect(container.querySelectorAll("article")).toHaveLength(1);
  await act(async () => window.history.replaceState(null, "", "/wallet?q=nothing"));
  expect(container.textContent).toContain("No cards match");
  await press("Clear filters");
  expect(window.location.search).toBe("");
  expect(container.querySelectorAll("article")).toHaveLength(2);
});
it("asks before a half-filled card is lost, and says when one was added", async () => {
  const loyalty = CARD_TYPES.find(({ id }) => id === "loyalty");
  const saved = { ...passport, name: "Beans" };
  state.repository.save = vi.fn(async () => saved);
  const close = vi.fn();
  const added = vi.fn();
  const pressEscape = () =>
    act(async () =>
      document
        .querySelector('[role="dialog"]')
        ?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })),
    );
  await act(async () => root.render(<ItemForm type={loyalty} close={close} added={added} />));
  await pressEscape();
  expect(close).toHaveBeenCalledTimes(1);
  await fill("Name for this card", "Beans");
  expect(leavingNeedsWarning()).toBe(true);
  await pressEscape();
  expect(close).toHaveBeenCalledTimes(1);
  expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain(
    "Discard this card?",
  );
  await press("Keep editing");
  expect(field("Name for this card").value).toBe("Beans");
  close.mockImplementation(() => expect(leavingNeedsWarning()).toBe(false));
  await press("Add to wallet");
  expect(close).toHaveBeenCalledTimes(2);
  expect(added).toHaveBeenCalledExactlyOnceWith(saved);
});
it("offers to open the card that was just added", async () => {
  state.repository.save = vi.fn(async () => passport);
  await act(async () => root.render(<Page />));
  window.history.pushState({ walletLayer: true }, "", "/wallet?view=new&type=passport");
  await act(async () => {});
  await fill("Name for this card", passport.name);
  await press("Add to wallet");
  await says(`Added “${passport.name}”`);
  await vi.waitFor(() => expect(window.location.search).toBe(""));
  await press("Open");
  expect(window.location.search).toBe("?card=two.ttl");
});
it("F2: wallet's undo runs before the shell's bubble listener, once, and skips handled events", async () => {
  await act(async () => root.render(<WalletHome />));
  await press(item.name);
  await press("Delete");
  // A shell-style bubble listener must see the event already handled.
  const seen: boolean[] = [];
  const shell = (event: KeyboardEvent) => seen.push(event.defaultPrevented);
  document.addEventListener("keydown", shell);
  // An earlier owner of the key (for example an app surface) keeps it: the wallet skips.
  const claim = (event: KeyboardEvent) => event.preventDefault();
  window.addEventListener("keydown", claim, true);
  await act(async () =>
    document.dispatchEvent(
      new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true, cancelable: true }),
    ),
  );
  window.removeEventListener("keydown", claim, true);
  expect(state.getSnapshot().items).toEqual([]);
  await act(async () =>
    document.dispatchEvent(
      new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true, cancelable: true }),
    ),
  );
  document.removeEventListener("keydown", shell);
  expect(state.getSnapshot().items).toEqual([item]);
  expect(seen).toEqual([true, true]);
});
it("shows skipped record warnings without hiding valid cards", async () => {
  vi.mocked(state.repository.list).mockImplementationOnce(async (report) => {
    report?.("broken.ttl");
    return [item];
  });
  await state.refresh();
  await act(async () => root.render(<WalletHome />));
  expect(container.textContent).toContain("1 card couldn't be read");
  expect(container.querySelector("article")?.textContent).toContain(item.name);
});
it("labels a credential's unverified expiry as its own claim in Expiring soon", async () => {
  const soon = new Date(Date.now() + 10 * 86_400_000);
  vi.mocked(state.repository.list).mockResolvedValueOnce([
    { ...item, expires: soon },
    { ...passport, expires: soon },
  ]);
  await state.refresh();
  await act(async () => root.render(<WalletHome />));
  const buttons = [
    ...(container.querySelector('[aria-label="Expiring soon"]')?.querySelectorAll("button") ?? []),
  ].map((element) => element.textContent);
  expect(buttons).toEqual([
    `${item.name} says it expires in 10 days`,
    "Alice's passport expires in 10 days",
  ]);
});
it("opens a card at its own address, with a private number hidden until asked for", async () => {
  vi.mocked(state.repository.list).mockResolvedValueOnce([passport]);
  await state.refresh();
  await act(async () => root.render(<WalletHome />));
  expect(container.textContent).not.toContain(passport.identifier);
  await press(passport.name);
  expect(window.location.search).toBe("?card=two.ttl");
  const dialog = () => document.querySelector('[role="dialog"]')?.textContent;
  expect(dialog()).toContain("•••• 0042");
  expect(dialog()).not.toContain(passport.identifier);
  await press("Show number");
  expect(dialog()).toContain(passport.identifier);
});
it("gives the barcode screen and the form their own place for the Back button to leave", async () => {
  const gym: WalletRecord = { ...passport, name: "Gym", kind: "membership", identifier: "GYM108" };
  vi.mocked(state.repository.list).mockResolvedValueOnce([gym]);
  await state.refresh();
  await act(async () => root.render(<WalletHome />));
  await press("Show the barcode for Gym");
  expect(window.location.search).toBe("?card=two.ttl&view=show");
  expect(window.history.state).toMatchObject({ walletLayer: true });
  await act(async () => root.render(null));
  window.history.replaceState(null, "", "?view=new&type=loyalty");
  await act(async () => root.render(<WalletHome />));
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Add loyalty card");
  await press("Cancel");
  expect(window.location.search).toBe("");
});
it("holds a membership up as a barcode, and says when a number can't be one", async () => {
  const gym: WalletRecord = { ...passport, name: "Gym", kind: "membership", identifier: "GYM 108" };
  vi.mocked(state.repository.list).mockResolvedValueOnce([
    gym,
    { ...gym, url: "https://pod.example/wallet/three.ttl", name: "Café", identifier: "CAFÉ-1" },
  ]);
  await state.refresh();
  await act(async () => root.render(<WalletHome />));
  await press("Show the barcode for Gym");
  const dialog = () => document.querySelector('[role="dialog"]') as HTMLElement;
  expect(dialog().querySelector("svg[role=img]")?.getAttribute("aria-label")).toBe(
    "Barcode for GYM108",
  );
  // White whatever the theme, or a reader can't see the bars.
  expect(dialog().querySelector("svg rect")?.getAttribute("fill")).toBe("white");
  expect(dialog().textContent).toContain("GYM 108");
  await press("Done");
  await press("Show the barcode for Café");
  expect(dialog().querySelector("svg[role=img]")).toBeNull();
  expect(dialog().textContent).toContain("CAFÉ-1");
  expect(dialog().textContent).toContain("can't hold the character “É”");
});
it("asks only what a kind needs, and keeps what was typed when the kind changes", async () => {
  const save = vi.spyOn(state, "save").mockResolvedValue({ ...passport });
  const close = vi.fn();
  await act(async () => root.render(<ItemForm close={close} />));
  const choose = (label: string) =>
    act(async () =>
      [...document.querySelectorAll<HTMLButtonElement>(".wallet-picker button")]
        .find((element) => element.querySelector("b")?.textContent === label)
        ?.click(),
    );
  await choose("Passport");
  expect(field("Name on the card")).not.toBeNull();
  await fill("Passport number", "1234 5678");
  await press("Change");
  await choose("Library card");
  expect(field("Name on the card")).toBeNull();
  expect(field("Borrower number").value).toBe("1234 5678");
  await fill("Library", "Merewick library");
  await press("Add to wallet");
  expect(save.mock.calls[0]?.[0]).toMatchObject({
    name: "Merewick library card",
    kind: "library-card",
    tags: [],
    identifier: "1234 5678",
  });
  expect(close).toHaveBeenCalledOnce();
});
// The form used to close whatever was open by the time the save finished.
it("leaves what is open alone when Back takes the form away during a save", async () => {
  let saved = (_: WalletRecord) => {};
  vi.spyOn(state, "save").mockReturnValue(
    new Promise((resolve) => {
      saved = resolve;
    }),
  );
  const close = vi.fn();
  await act(async () => root.render(<ItemForm item={passport} close={close} />));
  await press("Save changes");
  await act(async () => root.render(<p>The card</p>));
  await act(async () => saved(passport));
  expect(close).not.toHaveBeenCalled();
});
it("keeps details a kind doesn't ask for, and moves an old card to its own kind, when it is edited", async () => {
  const save = vi.spyOn(state, "save").mockResolvedValue({ ...passport });
  const kept: WalletRecord = {
    ...passport,
    kind: "membership",
    tags: ["Loyalty card", "town"],
    holderName: "Alice Wilder",
    validFrom: new Date("2020-01-02T00:00:00Z"),
    favourite: true,
    file: "https://pod.example/wallet/files/scan",
  };
  await act(async () => root.render(<ItemForm item={kept} close={vi.fn()} />));
  await fill("Notes", "Ask at the desk");
  await press("Save changes");
  const { modified: _modified, url: _url, etag: _etag, ...rest } = kept;
  expect(save.mock.calls[0]?.[0]).toMatchObject({
    ...rest,
    kind: "loyalty-card",
    tags: ["town"],
    notes: "Ask at the desk",
  });
  expect(save.mock.calls[0]?.[1]).toBe(kept);
});
it("keeps the form and what was typed when saving fails", async () => {
  const save = vi.spyOn(state, "save").mockRejectedValueOnce(new Error("offline"));
  const close = vi.fn();
  await act(async () => root.render(<ItemForm item={passport} close={close} />));
  await fill("Notes", "Keep me");
  await press("Save changes");
  expect(document.querySelector('[role="alert"]')?.textContent).toContain("Couldn't save");
  // The message is brought into view on the next frame.
  await vi.waitFor(() => expect(scrolled).toHaveBeenCalled());
  expect(field("Notes").value).toBe("Keep me");
  // Another device got there first: saving again must not overwrite it.
  save.mockRejectedValueOnce(Object.assign(new Error("412"), { code: "precondition-failed" }));
  await press("Save changes");
  expect(document.querySelector('[role="alert"]')?.textContent).toContain("changed somewhere else");
  expect(close).not.toHaveBeenCalled();
});
it("offers no renewal reminder for a ticket", async () => {
  const props = {
    close: vi.fn(),
    edit: vi.fn(),
    remove: vi.fn(),
    show: vi.fn(),
    onChecked: vi.fn(),
    focusCard: vi.fn(),
  };
  await act(async () => root.render(<ItemDetail item={passport} {...props} />));
  expect(button("Remind me to renew")).toBeTruthy();
  await act(async () =>
    root.render(<ItemDetail item={{ ...passport, kind: "ticket" }} {...props} />),
  );
  expect(() => button("Remind me to renew")).toThrow();
});
it("shows what can be kept in an empty wallet and starts from the kind chosen", async () => {
  vi.mocked(state.repository.list).mockResolvedValueOnce([]);
  await state.refresh();
  await act(async () => root.render(<WalletHome />));
  const insurance = [...container.querySelectorAll<HTMLButtonElement>(".wallet-empty button")].find(
    (element) => element.querySelector("b")?.textContent === "Insurance",
  );
  await act(async () => insurance?.click());
  expect(document.querySelector('[role="dialog"] h2')?.textContent).toBe("Add insurance");
  expect(field("Policy number")).not.toBeNull();
});
it("shows an unsupported pod distinctly when the list is refused", async () => {
  vi.mocked(state.repository.list).mockRejectedValueOnce(new WalletUnsupportedError());
  await state.refresh();
  await act(async () => root.render(<WalletHome />));
  const alert = container.querySelector('[role="alert"]')?.textContent ?? "";
  expect(alert).toContain("This pod's access setup isn't supported by Wallet yet.");
  expect(alert).not.toContain("Check Wallet permissions");
});
