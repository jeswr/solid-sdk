// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// @vitest-environment jsdom
import { WalletPrivacyError, type WalletRecord, WalletUnsupportedError } from "@jeswr/solid-wallet";
import { Toaster } from "@jeswr/suite-ui";
import { strToU8, zipSync } from "fflate";
import { act, useState, useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AttachedFile } from "@/apps/wallet/components/attached-file";
import { CodeSymbol } from "@/apps/wallet/components/code-symbol";
import { ItemDetail } from "@/apps/wallet/components/item-detail";
import { ItemForm } from "@/apps/wallet/components/item-form";
import { ShowMode } from "@/apps/wallet/components/show-mode";
import { WalletHome } from "@/apps/wallet/components/wallet-home";
import { type SidebarCards, WalletSidebar } from "@/apps/wallet/components/wallet-sidebar";
import { CARD_TYPES } from "@/apps/wallet/lib/card-types";
import { drawCode, type Found, readCode } from "@/apps/wallet/lib/code-engine";
import { addYears, longDate, storedDay } from "@/apps/wallet/lib/dates";
import { addReminder } from "@/apps/wallet/lib/reminder";
import { createWalletState, type WalletState } from "@/apps/wallet/state/wallet-state";
import { leavingNeedsWarning } from "@/shell/lib/leave-warning";
import { serveZxing } from "./wallet-zxing";

/** Drawing is real, except that ZXing is served from its package; what a picture holds is set here. */
const picture = vi.hoisted(() => ({
  holds: undefined as unknown,
  pixels: undefined as unknown,
  canvases: new Set<unknown>(),
}));
vi.mock("@/apps/wallet/lib/code-engine", async (original) => {
  const engine = await original<typeof import("@/apps/wallet/lib/code-engine")>();
  return {
    ...engine,
    drawCode: vi.fn(engine.drawCode),
    readCode: vi.fn(async () => {
      if (picture.holds instanceof Error) throw picture.holds;
      return picture.holds;
    }),
  };
});
vi.mock("@/apps/wallet/lib/code-picture", async (original) => ({
  ...(await original<typeof import("@/apps/wallet/lib/code-picture")>()),
  pixelsOf: (...frame: unknown[]) => {
    if (picture.pixels instanceof Error) throw picture.pixels;
    picture.canvases.add(frame[4]);
    return {};
  },
  pixelsOfPhoto: async () => {
    if (picture.pixels instanceof Error) throw picture.pixels;
    return {};
  },
}));
vi.mock("@/apps/wallet/lib/reminder", async (original) => ({
  ...(await original<typeof import("@/apps/wallet/lib/reminder")>()),
  addReminder: vi.fn(),
}));
let state: WalletState;
// One object for the whole test, as the real provider gives: a new one starts a new check.
const session = {
  mode: "demo",
  storageUrl: "https://pod.example/",
  webId: "https://pod.example/profile#me",
  fetch: vi.fn(),
};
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
  vi.unstubAllGlobals();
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
it("a refused credential explains access, stays unchecked and can be tried again", async () => {
  const read = vi.mocked(state.repository.credential);
  read.mockRejectedValueOnce(new Error("Private file path", { cause: { status: 403 } }));
  await act(async () => root.render(<WalletHome />));
  await press(item.name);
  const message = () => document.querySelector(".wallet-check-result")?.textContent;
  expect(message()).toContain("You don't have access to the credential file.");
  expect(document.querySelector(".wallet-check")?.textContent).not.toContain("Private file path");
  expect(container.querySelector("article")?.textContent).toContain("Couldn't be checked");
  await press("Check again");
  expect(read).toHaveBeenCalledTimes(2);
  expect(message()).not.toContain("don't have access");
  expect(message()).toContain("Couldn't check this credential");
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
  expect(added).toHaveBeenCalledExactlyOnceWith([saved]);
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
it("dismisses the add notice on opening a card without having to use its Open button", async () => {
  state.repository.save = vi.fn(async () => passport);
  await act(async () => root.render(<Page />));
  await act(async () =>
    window.history.pushState({ walletLayer: true }, "", "/wallet?view=new&type=passport"),
  );
  await fill("Name for this card", passport.name);
  await press("Add to wallet");
  const notice = `Added “${passport.name}”`;
  await says(notice);
  await vi.waitFor(() => expect(window.location.search).toBe(""));
  await press(passport.name);
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(document.body.textContent).not.toContain(notice);
  });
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
it.each([
  "membership",
  "loyalty",
  "passport",
])("keeps a blank %s open with a way to put it right", async (kind) => {
  const save = vi.spyOn(state, "save").mockResolvedValue(passport);
  await act(async () => root.render(<ItemForm type={ofType(kind)} close={vi.fn()} />));
  await fill("Name for this card", "   ");
  await press("Add to wallet");
  expect(save).not.toHaveBeenCalled();
  expect(document.querySelector('[role="alert"]')?.textContent).toMatch(/name.*number/);
  await vi.waitFor(() => expect(document.activeElement).toBe(field("Name for this card")));
  await fill("Name for this card", "Bouldering");
  await press("Add to wallet");
  expect(savedCard(save).name).toBe("Bouldering");
});
it("asks about a two-digit year and keeps all the fields until it is corrected", async () => {
  const save = vi.spyOn(state, "save").mockResolvedValue(passport);
  await act(async () => root.render(<ItemForm type={ofType("passport")} close={vi.fn()} />));
  await fill("Passport number", "ABC9");
  await fill("Expires", "0027-02-28");
  await press("Add to wallet");
  expect(save).not.toHaveBeenCalled();
  expect(document.querySelector('[role="alert"]')?.textContent).toMatch(/year.*1900/);
  await vi.waitFor(() => expect(document.activeElement).toBe(field("Expires")));
  await fill("Expires", "2027-02-28");
  await fill("Valid from", "0026-02-28");
  await press("Add to wallet");
  expect(save).not.toHaveBeenCalled();
  await vi.waitFor(() => expect(document.activeElement).toBe(field("Valid from")));
  await fill("Valid from", "2026-02-28");
  await press("Add to wallet");
  expect(savedCard(save)).toMatchObject({ identifier: "ABC9", expires: new Date("2027-02-28") });
});
it("waits for agreement to add a duplicate and doesn't match an edited card to itself", async () => {
  const existing = cardOf("loyal", {
    name: "Boots",
    kind: "loyalty-card",
    identifier: "6338 1234 5678",
  });
  vi.mocked(state.repository.list).mockResolvedValue([existing]);
  await state.refresh();
  const save = vi.spyOn(state, "save").mockResolvedValue(existing);
  await act(async () => root.render(<ItemForm type={ofType("loyalty")} close={vi.fn()} />));
  await fill("Card number", "633812345678");
  await press("Add to wallet");
  expect(save).not.toHaveBeenCalled();
  expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain("Boots");
  await press("Keep editing");
  expect(field("Card number").value).toBe("633812345678");
  await press("Add to wallet");
  await press("Add another");
  expect(save).toHaveBeenCalledOnce();
  await act(async () => root.render(<ItemForm key="edit" item={existing} close={vi.fn()} />));
  await fill("Notes", "Kept");
  await press("Save changes");
  expect(savedCard(save).notes).toBe("Kept");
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
it("distinguishes a refused edit from a lost connection without losing the new notes", async () => {
  const denied = new Error("Write", { cause: { status: 403 } });
  const save = vi
    .spyOn(state, "save")
    .mockRejectedValueOnce(denied)
    .mockRejectedValueOnce(new WalletPrivacyError())
    .mockResolvedValue(passport);
  const close = vi.fn();
  await act(async () => root.render(<ItemForm item={passport} close={close} />));
  await fill("Notes", "Ring the desk first");
  await press("Save changes");
  const error = document.querySelector('[role="alert"]')?.textContent;
  expect(error).toContain("You don't have access");
  expect(error).not.toMatch(/connection/);
  expect(close).not.toHaveBeenCalled();
  expect(field("Notes").value).toBe("Ring the desk first");
  await press("Save changes");
  expect(document.querySelector('[role="alert"]')?.textContent).toContain("confirm private access");
  expect(field("Notes").value).toBe("Ring the desk first");
  await press("Save changes");
  expect(savedCard(save).notes).toBe("Ring the desk first");
  expect(close).toHaveBeenCalledOnce();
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
    renew: vi.fn(),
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

const ofType = (id: string) => CARD_TYPES.find((type) => type.id === id);
const code = () => document.querySelector('[role="dialog"] svg[role="img"]');
const drawn = (label: string) =>
  vi.waitFor(async () => {
    await act(async () => {});
    expect(code()?.getAttribute("aria-label")).toBe(label);
  });
/** The hidden file input behind a button drawn as a label. */
const photoOf = (label: string) => {
  const input = [...document.querySelectorAll<HTMLLabelElement>("label.wallet-file")]
    .find((element) => element.textContent?.trim() === label)
    ?.querySelector("input");
  if (!input) throw new Error(`No photo button called ${label}`);
  return input;
};
const choosePhoto = (label: string, holds: Found | Error) =>
  act(async () => {
    picture.holds = holds;
    const input = photoOf(label);
    Object.defineProperty(input, "files", {
      configurable: true,
      value: [new File(["x"], "card.png", { type: "image/png" })],
    });
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
const chooseKind = (kind: string) =>
  act(async () => {
    const select = field("Kind of code") as unknown as HTMLSelectElement;
    select.value = kind;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
const alertText = () => document.querySelector('.wallet-form [role="alert"]')?.textContent;
const savedCard = (save: { mock: { calls: unknown[][] } }) =>
  save.mock.calls.at(-1)?.[0] as Record<string, unknown>;

it("takes a card's code from a photo, shows it, fills the empty number and saves no photo", async () => {
  serveZxing();
  const save = vi.spyOn(state, "save").mockResolvedValue({ ...passport });
  await act(async () => root.render(<ItemForm type={ofType("loyalty")} close={vi.fn()} />));
  await choosePhoto("From a photo", { state: "found", code: "barcodeEAN:2633005550195" });
  await drawn("EAN barcode");
  expect(field("Card number").value).toBe("2633005550195");
  expect(document.body.textContent).toContain("EAN barcode added, and the number filled in.");
  expect((field("Kind of code") as unknown as HTMLSelectElement).value).toBe("ean");
  expect(leavingNeedsWarning()).toBe(true);
  await press("Add to wallet");
  expect(savedCard(save).code).toBe("barcodeEAN:2633005550195");
  expect(savedCard(save).identifier).toBe("2633005550195");
  expect(savedCard(save).file).toBeUndefined();
  expect(save.mock.calls[0]?.[2]).toBeUndefined();
});
it("leaves a number that is there, and one that isn't a number, alone", async () => {
  serveZxing();
  await act(async () => root.render(<ItemForm type={ofType("ticket")} close={vi.fn()} />));
  await choosePhoto("From a photo", { state: "found", code: "qrCode:https://t.example/1" });
  await drawn("QR code");
  expect(field("Booking reference").value).toBe("");
  await fill("Booking reference", "EX4Q8R");
  await choosePhoto("From a photo", { state: "found", code: "qrCode:12345" });
  expect(field("Booking reference").value).toBe("EX4Q8R");
  expect(field("What it holds").value).toBe("12345");
});
it("a late photo scan cannot overwrite a manual code or bring back one just removed", async () => {
  serveZxing();
  await act(async () => root.render(<ItemForm type={ofType("ticket")} close={vi.fn()} />));
  await chooseKind("qr");
  const delayed = Promise.withResolvers<Found>();
  vi.mocked(readCode).mockReturnValueOnce(delayed.promise);
  await choosePhoto("From a photo", { state: "none" });
  await fill("What it holds", "Use this code");
  await act(async () => delayed.resolve({ state: "found", code: "qrCode:123456789" }));
  expect(field("What it holds").value).toBe("Use this code");
  expect(field("Booking reference").value).toBe("");
  await drawn("QR code");

  const next = Promise.withResolvers<Found>();
  vi.mocked(readCode).mockReturnValueOnce(next.promise);
  await choosePhoto("From a photo", { state: "none" });
  await press("Remove code");
  await act(async () => next.resolve({ state: "found", code: "qrCode:987654321" }));
  expect(field("What it holds")).toBeNull();
  expect(field("Booking reference").value).toBe("");
});
it("says so when a picture has no code, can't be opened or holds data it can't keep", async () => {
  await act(async () => root.render(<ItemForm type={ofType("ticket")} close={vi.fn()} />));
  await choosePhoto("From a photo", { state: "none" });
  expect(alertText()).toContain("No code was found in that picture");
  await choosePhoto("From a photo", { state: "inexact" });
  expect(alertText()).toContain("can't copy this code exactly");
  await choosePhoto("From a photo", new Error("fetch failed"));
  expect(alertText()).toContain("The code reader didn't load");
  picture.pixels = new Error("not a picture");
  await choosePhoto("From a photo", { state: "none" });
  picture.pixels = undefined;
  expect(alertText()).toContain("couldn't be opened");
  expect(code()).toBeNull();
});
it("lets a person choose the kind by hand, stops a code that can't be drawn, and removes it", async () => {
  serveZxing();
  const save = vi.spyOn(state, "save").mockResolvedValue({ ...passport });
  await act(async () => root.render(<ItemForm type={ofType("loyalty")} close={vi.fn()} />));
  await fill("Card number", "2633 0055 5019 4");
  await chooseKind("ean");
  expect(field("What it holds").value).toBe("2633005550194");
  await press("Add to wallet");
  expect(save).not.toHaveBeenCalled();
  expect(document.querySelector(".wallet-form > [role=alert]")?.textContent).toContain(
    "Check them against the card",
  );
  await fill("What it holds", "2633005550195");
  await drawn("EAN barcode");
  await chooseKind("qr");
  await drawn("QR code");
  await fill("What it holds", "");
  await press("Add to wallet");
  expect(save).not.toHaveBeenCalled();
  await press("Remove code");
  expect(field("What it holds")).toBeNull();
  await press("Add to wallet");
  expect(savedCard(save).code).toBeUndefined();
  expect(savedCard(save).identifier).toBe("2633 0055 5019 4");
});
it("keeps a code it can't draw when something else on the card is edited", async () => {
  const save = vi.spyOn(state, "save").mockResolvedValue({ ...passport });
  const odd = { ...passport, kind: "ticket" as const, code: "https://a.example/ticket.png" };
  await act(async () => root.render(<ItemForm item={odd} close={vi.fn()} />));
  expect(document.body.textContent).toContain("a kind of code Wallet can't draw");
  await fill("Notes", "Gate 4");
  await press("Save changes");
  expect(savedCard(save)).toMatchObject({ code: odd.code, notes: "Gate 4" });
});
it("offers no code on a passport, and shows one a card already has", async () => {
  await act(async () => root.render(<ItemForm item={passport} close={vi.fn()} />));
  expect(field("Kind of code")).toBeNull();
  const coded = { ...passport, code: "qrCode:A" };
  await act(async () => root.render(<ItemForm key="coded" item={coded} close={vi.fn()} />));
  expect(field("What it holds").value).toBe("A");
});
it("scans with the camera, then turns it off", async () => {
  serveZxing();
  const stop = vi.fn();
  const getUserMedia = vi.fn(async () => ({ getTracks: () => [{ stop }] }));
  Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia } });
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
  vi.spyOn(HTMLVideoElement.prototype, "videoWidth", "get").mockReturnValue(640);
  try {
    await act(async () => root.render(<ItemForm type={ofType("ticket")} close={vi.fn()} />));
    picture.holds = { state: "none" };
    await press("Scan code");
    await says("Point the camera at the whole code.");
    expect(document.activeElement).toBe(button("Stop scanning"));
    await press("Stop scanning");
    expect(stop).toHaveBeenCalledTimes(1);
    await press("Scan code");
    picture.holds = { state: "found", code: "aztecCode:M1WILDER/ALICE" };
    await drawn("Aztec code");
    expect(stop).toHaveBeenCalledTimes(2);
    expect(document.querySelector("video")).toBeNull();
    getUserMedia.mockRejectedValueOnce(Object.assign(new Error(), { name: "NotAllowedError" }));
    await press("Scan again");
    await says("Wallet isn't allowed to use the camera");
    getUserMedia.mockRejectedValueOnce(Object.assign(new Error(), { name: "NotFoundError" }));
    await press("Scan again");
    await says("No camera was found");
    // What was scanned before is still there.
    expect(field("What it holds").value).toBe("M1WILDER/ALICE");
  } finally {
    Reflect.deleteProperty(navigator, "mediaDevices");
  }
});
/** A camera that is allowed; the test ends its tracks as a phone would. */
function camera() {
  const tracks: { stop: ReturnType<typeof vi.fn>; onended?: () => void }[] = [];
  const getUserMedia = vi.fn(async () => {
    const track = { stop: vi.fn() };
    tracks.push(track);
    return { getTracks: () => [track] };
  });
  Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia } });
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
  vi.spyOn(HTMLVideoElement.prototype, "videoWidth", "get").mockReturnValue(640);
  picture.holds = { state: "none" };
  picture.canvases.clear();
  return {
    tracks,
    [Symbol.dispose]: () => void Reflect.deleteProperty(navigator, "mediaDevices"),
  };
}
// It used to run on out of sight, and could add a code to the card.
it("turns the camera off when another kind of card is being chosen", async () => {
  using phone = camera();
  await act(async () => root.render(<ItemForm type={ofType("ticket")} close={vi.fn()} />));
  await press("Scan code");
  await says("Point the camera at the whole code.");
  await press("Change");
  expect(phone.tracks[0]?.stop).toHaveBeenCalled();
  expect(document.querySelector("video")).toBeNull();
  await act(async () =>
    document.querySelector<HTMLElement>(".wallet-picker [aria-current]")?.click(),
  );
  expect(button("Scan code")).toBeTruthy();
});
it("says so when the phone takes the camera away or the page goes out of sight", async () => {
  using phone = camera();
  await act(async () => root.render(<ItemForm type={ofType("ticket")} close={vi.fn()} />));
  await press("Scan code");
  await says("Point the camera at the whole code.");
  await act(async () => phone.tracks[0]?.onended?.());
  expect(alertText()).toContain("something else needed it");
  await press("Scan code");
  await says("Point the camera at the whole code.");
  const seen = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
  await act(async () => document.dispatchEvent(new Event("visibilitychange")));
  seen.mockRestore();
  expect(phone.tracks[1]?.stop).toHaveBeenCalled();
  expect(alertText()).toContain("something else needed it");
  expect(button("Scan code")).toBeTruthy();
});
it("draws every frame on one canvas, and tells a picture it can't read from a reader it can't load", async () => {
  using _phone = camera();
  await act(async () => root.render(<ItemForm type={ofType("ticket")} close={vi.fn()} />));
  vi.mocked(readCode).mockClear();
  await press("Scan code");
  await vi.waitFor(() => expect(vi.mocked(readCode).mock.calls.length).toBeGreaterThan(2));
  expect(picture.canvases.size).toBe(1);
  const [canvas] = picture.canvases as Set<HTMLCanvasElement>;
  expect(canvas).toBeInstanceOf(HTMLCanvasElement);
  picture.pixels = new Error("no canvas");
  await says("The camera's picture couldn't be read");
  picture.pixels = undefined;
  expect(canvas?.width).toBe(0);
  picture.holds = new Error("fetch failed");
  await press("Scan code");
  await says("The code reader didn't load");
});
// Nothing in these barcodes shows a misread, and a slanted look can drop some digits.
it("reads a barcode without a check digit twice before it counts", async () => {
  serveZxing();
  using _phone = camera();
  await act(async () => root.render(<ItemForm type={ofType("loyalty")} close={vi.fn()} />));
  const looks: Found[] = [
    { state: "found", code: "barcodeITF:1234" },
    { state: "found", code: "barcodeITF:12345678" },
    { state: "none" },
    { state: "found", code: "barcodeITF:12345678" },
    { state: "found", code: "barcodeITF:12345678" },
  ];
  for (const look of looks) vi.mocked(readCode).mockResolvedValueOnce(look);
  vi.mocked(readCode).mockClear();
  await press("Scan code");
  await drawn("ITF barcode");
  expect(field("What it holds").value).toBe("12345678");
  expect(readCode).toHaveBeenCalledTimes(looks.length);
});
it("can't save a card while a photo is still being looked through", async () => {
  serveZxing();
  await act(async () => root.render(<ItemForm type={ofType("loyalty")} close={vi.fn()} />));
  let read = (_: Found) => {};
  vi.mocked(readCode).mockReturnValueOnce(new Promise((resolve) => (read = resolve)));
  await choosePhoto("From a photo", { state: "none" });
  expect(document.body.textContent).toContain("Looking for a code…");
  expect(button("Add to wallet").disabled).toBe(true);
  await act(async () => read({ state: "found", code: "qrCode:42" }));
  expect(button("Add to wallet").disabled).toBe(false);
  expect(field("What it holds").value).toBe("42");
});
// The browser can answer the permission question long after the form has gone.
it("turns the camera off when the form closes before the camera has opened", async () => {
  const stop = vi.fn();
  let opened = (_: unknown) => {};
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: { getUserMedia: () => new Promise((resolve) => (opened = resolve)) },
  });
  try {
    await act(async () => root.render(<ItemForm type={ofType("ticket")} close={vi.fn()} />));
    await press("Scan code");
    await act(async () => root.render(null));
    await act(async () => opened({ getTracks: () => [{ stop }] }));
    expect(stop).toHaveBeenCalledOnce();
  } finally {
    Reflect.deleteProperty(navigator, "mediaDevices");
  }
});
it("uses the phone's own camera screen where the page can't open the camera", async () => {
  await act(async () => root.render(<ItemForm type={ofType("ticket")} close={vi.fn()} />));
  expect(photoOf("Scan code").getAttribute("capture")).toBe("environment");
  expect(photoOf("From a photo").getAttribute("capture")).toBeNull();
});
it("holds up a ticket's own code, never one made from its booking reference", async () => {
  serveZxing();
  const ticket = { ...passport, kind: "ticket" as const, name: "Flight", identifier: "EX4Q8R" };
  const props = { close: vi.fn(), focusCard: vi.fn() };
  await act(async () => root.render(<ShowMode item={ticket} {...props} />));
  expect(code()).toBeNull();
  expect(document.body.textContent).toContain("edit the card and scan it from your ticket");
  const coded = { ...ticket, code: "aztecCode:M1WILDER/ALICE" };
  await act(async () => root.render(<ShowMode item={coded} {...props} />));
  await drawn("Aztec code for Flight");
  expect(code()?.querySelector("rect")?.getAttribute("fill")).toBe("white");
  expect(document.body.textContent).not.toContain("Code 128");
  // A square code has nothing written under it; its text is for the reader only.
  expect(document.querySelector("figcaption")).toBeNull();
  expect(document.body.textContent).toContain("EX4Q8R");
});
it("says when the pod refuses an attachment in both views and still allows a retry", async () => {
  const file = "https://pod.example/wallet/files/front";
  const withFile = { ...passport, file };
  const preview = vi.fn(async () => {
    throw new Error("Preview failed", {
      cause: Object.assign(new Error("private"), { status: 403 }),
    });
  });
  state.repository.preview = preview;
  await act(async () => root.render(<AttachedFile item={withFile} />));
  expect(document.body.textContent).toContain("You don't have access");
  expect(document.body.textContent).not.toContain("Check your connection");
  await press("Try again");
  expect(preview).toHaveBeenCalledTimes(2);
  await act(async () =>
    root.render(<ShowMode item={withFile} close={vi.fn()} focusCard={vi.fn()} />),
  );
  expect(document.body.textContent).toContain("You don't have access");
  await press("Try again");
  expect(preview).toHaveBeenCalledTimes(4);
});
// UPC-A numbers are stored with a 0 before them, which is not on the card.
it("gives a UPC-A number as the card prints it", async () => {
  serveZxing();
  await act(async () => root.render(<ItemForm type={ofType("loyalty")} close={vi.fn()} />));
  await choosePhoto("From a photo", { state: "found", code: "barcodeEAN:0036000291452" });
  expect(field("Card number").value).toBe("036000291452");
  const card = { ...passport, kind: "loyalty-card" as const, code: "barcodeEAN:0036000291452" };
  const props = { close: vi.fn(), focusCard: vi.fn() };
  const show = (identifier: string) =>
    act(async () => root.render(<ShowMode item={{ ...card, identifier }} {...props} />));
  await show("42");
  expect(document.querySelector("figcaption")?.textContent).toBe("036000291452");
  // Nothing to add when the number is there, also as it used to be filled in.
  for (const number of ["0360 0029 1452", "0036000291452"]) {
    await show(number);
    expect(document.querySelector("figcaption")).toBeNull();
  }
});
it("names the list's button after what it shows", async () => {
  state.dispose();
  const card = (name: string, extra: object) => ({
    ...passport,
    url: `${passport.url}/${name}`,
    name,
    ...extra,
  });
  vi.mocked(state.repository.list).mockResolvedValue([
    card("Flight", { kind: "ticket", code: "aztecCode:M1" }),
    card("Market", { kind: "loyalty-card", identifier: "42" }),
  ] as WalletRecord[]);
  state = createWalletState(state.repository, vi.fn());
  await state.refresh();
  await act(async () => root.render(<Page />));
  expect(button("Show the code for Flight")).toBeTruthy();
  expect(button("Show the barcode for Market")).toBeTruthy();
});
it("writes what a barcode holds beneath it, once", async () => {
  serveZxing();
  const card = { ...passport, kind: "loyalty-card" as const, name: "Market", identifier: "42" };
  const props = { close: vi.fn(), focusCard: vi.fn() };
  const show = (extra: object) =>
    act(async () => root.render(<ShowMode item={{ ...card, ...extra }} {...props} />));
  await show({ code: "barcodeEAN:2633005550195" });
  await drawn("EAN barcode for Market");
  expect(document.querySelector("figcaption")?.textContent).toBe("2633005550195");
  await show({ code: "barcodeEAN:2633005550195", identifier: "2633 0055 5019 5" });
  expect(document.querySelector("figcaption")).toBeNull();
  await show({ code: "https://a.example/card.png" });
  expect(code()).toBeNull();
  expect(document.body.textContent).toContain("a kind of code Wallet can't draw");
});
it("offers to try again when the drawing module can't be fetched", async () => {
  serveZxing();
  vi.mocked(drawCode).mockRejectedValueOnce(new Error("offline"));
  await act(async () => root.render(<CodeSymbol code={{ kind: "qr", content: "A" }} name="A" />));
  await says("Couldn't draw the QR code");
  await press("Try again");
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(container.querySelector("svg")?.getAttribute("aria-label")).toBe("QR code for A");
  });
});
it("names the open card's button after what it shows", async () => {
  const props = {
    close: vi.fn(),
    edit: vi.fn(),
    renew: vi.fn(),
    remove: vi.fn(),
    show: vi.fn(),
    onChecked: vi.fn(),
    focusCard: vi.fn(),
  };
  const ticket = { ...passport, kind: "ticket" as const };
  const detail = (extra: object) =>
    act(async () => root.render(<ItemDetail item={{ ...ticket, ...extra }} {...props} />));
  await detail({});
  expect(button("Show full screen")).toBeTruthy();
  await detail({ code: "qrCode:A", identifier: undefined });
  expect(button("Show code")).toBeTruthy();
  await detail({ kind: "membership" });
  expect(button("Show barcode")).toBeTruthy();
});

/** Everything a person walks through in Wallet. */
const cardOf = (file: string, extra: Partial<WalletRecord> & { code?: string }): WalletRecord => ({
  ...passport,
  url: `https://pod.example/wallet/${file}.ttl`,
  ...extra,
});
async function holding(...items: WalletRecord[]) {
  vi.mocked(state.repository.list).mockResolvedValue(items);
  await state.refresh();
  await act(async () => root.render(<Page />));
}
const day = (days: number) => new Date(Date.now() + days * 86_400_000);
const listed = () =>
  [...container.querySelectorAll("article h2")].map((element) => element.textContent);
const focused = () => document.activeElement?.textContent;

// It used to stay among the cards, with a Show button, for ever.
it("folds away a ticket that is over, and shows it when it is searched for", async () => {
  await holding(
    cardOf("old", { name: "Old play", kind: "ticket", expires: day(-30) }),
    cardOf("gym", { name: "Gym", kind: "membership", expires: day(400) }),
  );
  const past = () => document.querySelector<HTMLDetailsElement>(".wallet-past");
  expect(listed()).toEqual(["Gym", "Old play"]);
  expect(past()?.querySelector("summary")?.textContent).toBe("Past tickets (1)");
  expect(past()?.open).toBe(false);
  await act(async () => window.history.replaceState(null, "", "/wallet?q=play"));
  expect(listed()).toEqual(["Old play"]);
  expect(past()?.open).toBe(true);
});
// Focus used to fall to the page's body.
it("moves the keyboard to the next card after a delete, to the card after Undo, and at last to New card", async () => {
  await holding(
    cardOf("a", { name: "Aquarium", kind: "membership" }),
    cardOf("b", { name: "Books", kind: "membership" }),
    cardOf("c", { name: "Cinema", kind: "membership" }),
  );
  await press("Books");
  await press("Delete");
  await vi.waitFor(() => expect(focused()).toBe("Cinema"));
  await says("Deleted “Books”");
  await press("Undo");
  await vi.waitFor(() => expect(focused()).toBe("Books"));
  for (const [name, next] of [
    ["Cinema", "Books"],
    ["Books", "Aquarium"],
    ["Aquarium", "New card"],
  ] as const) {
    await press(name);
    await press("Delete");
    await vi.waitFor(() => expect(focused()?.trim()).toBe(next));
  }
});
it("carries the keyboard on from Edit when the form closes, and from the new card once it is added", async () => {
  await holding(passport);
  await press(passport.name);
  await press("Edit");
  await press("Cancel");
  await vi.waitFor(() => expect(focused()?.trim()).toBe("Edit"));
  await press("Close");
  await vi.waitFor(() => expect(focused()).toBe(passport.name));
  const gym = cardOf("gym", { name: "Gym", kind: "membership" });
  state.repository.save = vi.fn(async () => gym);
  await press("New card");
  await press("Close");
  await vi.waitFor(() => expect(focused()?.trim()).toBe("New card"));
  await act(async () => {
    window.history.pushState({ walletLayer: true }, "", "/wallet?view=new&type=membership");
  });
  await fill("Name for this card", "Gym");
  await press("Add to wallet");
  await vi.waitFor(() => expect(focused()).toBe("Gym"));
});
it("leaves a scrolled picker at the start of the next step on a phone", async () => {
  await act(async () => root.render(<ItemForm close={vi.fn()} />));
  const dialog = document.querySelector<HTMLElement>('[role="dialog"]');
  if (!dialog) throw new Error("The card picker did not open.");
  dialog.scrollTop = 165;
  await act(async () =>
    [...dialog.querySelectorAll<HTMLButtonElement>(".wallet-picker button")]
      .find((element) => element.textContent?.startsWith("Library card"))
      ?.click(),
  );
  expect(field("Borrower number")).toBeTruthy();
  expect(dialog.scrollTop).toBe(0);
  expect(document.activeElement).toBe(dialog.querySelector("h2"));
  expect(focused()).toBe("Add library card");
  dialog.scrollTop = 329;
  await press("Change");
  expect(dialog.scrollTop).toBe(0);
  expect(document.activeElement).toBe(dialog.querySelector("h2"));
  expect(focused()).toBe("What would you like to add?");
});
it("starts in the first box with a mouse and keyboard, and leaves a phone's keys down", async () => {
  await act(async () => root.render(<ItemForm type={ofType("loyalty")} close={vi.fn()} />));
  expect(document.activeElement?.getAttribute("role")).toBe("dialog");
  await act(async () => root.render(null));
  const before = window.matchMedia;
  window.matchMedia = ((media: string) => ({
    ...before(media),
    matches: media === "(pointer: fine)",
  })) as typeof window.matchMedia;
  try {
    await act(async () => root.render(<ItemForm key="mouse" close={vi.fn()} />));
    await act(async () =>
      [...document.querySelectorAll<HTMLButtonElement>(".wallet-picker button")]
        .find((element) => element.textContent?.startsWith("Loyalty card"))
        ?.click(),
    );
    expect(document.activeElement).toBe(field("Card number"));
  } finally {
    window.matchMedia = before;
  }
});
// A second press while the code was being looked at used to add the card twice.
it("adds one card however often Add is pressed", async () => {
  serveZxing();
  const save = vi
    .spyOn(state, "save")
    .mockImplementation(() => new Promise<WalletRecord>(() => {}));
  await act(async () => root.render(<ItemForm type={ofType("loyalty")} close={vi.fn()} />));
  await choosePhoto("From a photo", { state: "found", code: "barcodeEAN:2633005550195" });
  await drawn("EAN barcode");
  await act(async () => {
    button("Add to wallet").click();
    button("Add to wallet").click();
  });
  await vi.waitFor(() => expect(save).toHaveBeenCalled());
  await act(async () => {});
  expect(save).toHaveBeenCalledOnce();
});
it("puts a new card in the place of the old one, and asks for its date", async () => {
  const old = cardOf("cover", {
    name: "Travel cover",
    kind: "insurance",
    identifier: "FF-731",
    notes: "Helpline",
    favourite: true,
    validFrom: day(-400),
    expires: day(-3),
  });
  await holding(old);
  const save = vi.spyOn(state, "save").mockResolvedValue(old);
  await press("Travel cover");
  await press("Enter the new one");
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Renew Travel cover");
  expect(document.activeElement).toBe(field("Expires"));
  expect(field("Expires").value).toBe("");
  expect(field("Valid from").value).toBe("");
  expect(field("Policy number").value).toBe("FF-731");
  expect(leavingNeedsWarning()).toBe(false);
  await press("Save changes");
  expect(save).not.toHaveBeenCalled();
  expect(document.querySelector(".wallet-form > [role=alert]")?.textContent).toContain(
    "Enter the new expiry date",
  );
  await press("1 year");
  await press("Save changes");
  expect(save.mock.calls[0]?.[1]).toBe(old);
  expect(savedCard(save)).toMatchObject({
    name: "Travel cover",
    notes: "Helpline",
    favourite: true,
    validFrom: undefined,
  });
  expect(Number(savedCard(save).expires)).toBeGreaterThan(Date.now());
});
// A policy renewed early used to end a year from today, short of what was paid for.
it("counts an early renewal from the day the old one ends", async () => {
  const until = day(27);
  const early = cardOf("cover", { name: "Travel cover", kind: "insurance", expires: until });
  await holding(early);
  await press("Travel cover");
  await press("Enter the new one");
  expect(document.body.textContent).toContain("Expires after the old one ends");
  await press("1 year");
  expect(field("Expires").value).toBe(addYears(storedDay(until), 1));
});
// It used to start again at the top of the card.
it("goes back to Enter the new one when a renewal is given up, and to Edit once it is saved", async () => {
  const old = cardOf("cover", { name: "Travel cover", kind: "insurance", expires: day(-3) });
  await holding(old);
  await press("Travel cover");
  await press("Enter the new one");
  await press("Cancel");
  await vi.waitFor(() => expect(focused()?.trim()).toBe("Enter the new one"));
  await press("Enter the new one");
  state.repository.save = vi.fn(async () => ({ ...old, expires: day(400) }));
  await press("1 year");
  await press("Save changes");
  await vi.waitFor(() => expect(focused()?.trim()).toBe("Edit"));
});
// There was no way to take an old scan off a card, only to replace it.
it("takes the attached photo off a card", async () => {
  const save = vi.spyOn(state, "save").mockResolvedValue(passport);
  const scanned = { ...passport, file: "https://pod.example/wallet/files/scan.jpg" };
  await act(async () => root.render(<ItemForm item={scanned} close={vi.fn()} />));
  await fill("Notes", "Kept");
  await press("Save changes");
  expect(savedCard(save).file).toBe(scanned.file);
  await act(async () => root.render(<ItemForm key="again" item={scanned} close={vi.fn()} />));
  await press("Remove");
  expect(leavingNeedsWarning()).toBe(true);
  expect(document.body.textContent).toContain("The old one is deleted when you save.");
  await press("Save changes");
  expect(savedCard(save).file).toBeUndefined();
});
it("an empty file can't replace a saved scan when the owner also edits the notes", async () => {
  const save = vi.spyOn(state, "save").mockResolvedValue(passport);
  const scanned = { ...passport, file: "https://pod.example/wallet/files/scan.jpg" };
  await act(async () => root.render(<ItemForm item={scanned} close={vi.fn()} />));
  await fill("Notes", "Keep these directions");
  await act(async () => {
    const input = photoOf("Choose another");
    Object.defineProperty(input, "files", {
      configurable: true,
      value: [new File([], "unreadable.pdf", { type: "application/pdf" })],
    });
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
  expect(alertText()).toContain("This file is empty");
  expect(document.body.textContent).not.toContain("The old one is deleted");
  await press("Save changes");
  expect(savedCard(save)).toMatchObject({ file: scanned.file, notes: "Keep these directions" });
  expect(save.mock.calls[0]?.[2]).toBeUndefined();
});
it("explains the short Undo window and any file deletion before the person presses Delete", async () => {
  state.repository.preview = vi.fn(async () => new Blob(["%PDF"], { type: "application/pdf" }));
  await holding(
    cardOf("a", { name: "Scanned", file: "https://pod.example/wallet/files/scan" }),
    passport,
  );
  for (const name of ["Scanned", passport.name]) {
    await press(name);
    const description = button("Delete").getAttribute("aria-describedby");
    const warning = document.getElementById(description ?? "")?.textContent;
    expect(warning).toMatch(/8 seconds.*leave Wallet.*can't be undone/);
    if (name === "Scanned") expect(warning).toContain("and its attached file");
    await press("Close");
  }
});
it("says what a delete takes with it", async () => {
  state.repository.preview = vi.fn(async () => new Blob(["%PDF"], { type: "application/pdf" }));
  await holding(
    cardOf("a", { name: "Scanned", file: "https://pod.example/wallet/files/scan" }),
    passport,
  );
  const dialog = () => document.querySelector('[role="dialog"]')?.textContent;
  await press("Scanned");
  expect(dialog()).toContain("Deleting removes the card and its attached file.");
  await press("Close");
  await press(passport.name);
  expect(dialog()).not.toContain("Deleting removes");
});
// It promised to delete a file that another card uses, or that isn't Wallet's to delete.
it("says beforehand when a card's file stays, and why", async () => {
  state.repository.preview = vi.fn(async () => new Blob(["%PDF"], { type: "application/pdf" }));
  const file = "https://pod.example/wallet/files/scan";
  await holding(
    cardOf("a", { name: "Scanned", file }),
    cardOf("b", { name: "Copy", file: "https://pod.example/wallet/files/sc%61n" }),
    cardOf("c", { name: "Holiday", file: "https://pod.example/photos/beach.png" }),
  );
  const dialog = () => document.querySelector('[role="dialog"]')?.textContent;
  await press("Scanned");
  expect(dialog()).toContain(
    "Deleting removes the card. Its attached file stays, because another card uses it.",
  );
  await press("Edit");
  await press("Remove");
  expect(dialog()).toContain("The old one stays, because another card uses it.");
  await act(async () => root.render(null));
  window.history.replaceState(null, "", "/wallet");
  await act(async () => root.render(<Page />));
  await press("Holiday");
  expect(dialog()).toContain("stays, because it is kept outside Wallet's folder.");
});
it("has the code on the open card, so one press anywhere on a card is enough at a till", async () => {
  await holding(cardOf("gym", { name: "Gym", kind: "membership", identifier: "GYM108" }), passport);
  await press("Gym");
  expect(document.querySelector('[role="dialog"] svg[role=img]')?.getAttribute("aria-label")).toBe(
    "Barcode for GYM108",
  );
  await press("Close");
  await press(passport.name);
  expect(document.querySelector('[role="dialog"] svg[role=img]')).toBeNull();
});
it("tells two cards of one shop apart, and gives a favourite one name", async () => {
  await holding(
    cardOf("a", { name: "Market", kind: "loyalty-card", identifier: "555000111" }),
    cardOf("b", { name: "Market", kind: "loyalty-card", identifier: "555000222", favourite: true }),
  );
  expect(button("Show the barcode for Market, ends 0111")).toBeTruthy();
  expect(button("Favourite Market, ends 0111").getAttribute("aria-pressed")).toBe("false");
  expect(button("Favourite Market, ends 0222").getAttribute("aria-pressed")).toBe("true");
  await press("Market, ends 0222");
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain("555000222");
});
it("keeps the cards in reach: few warnings, and none over what was searched for", async () => {
  await holding(
    ...[1, 2, 3, 4, 5].map((at) =>
      cardOf(`c${at}`, { name: `Cover ${at}`, kind: "insurance", expires: day(at) }),
    ),
    passport,
  );
  const alerts = () => document.querySelectorAll(".wallet-alerts li button").length;
  expect(alerts()).toBe(4);
  await press("Show 2 more");
  expect(alerts()).toBe(5);
  await act(async () => window.history.replaceState(null, "", "/wallet?q=passport"));
  expect(alerts()).toBe(0);
  // One kind matches, so there is nothing to choose between.
  expect(document.querySelector(".wallet-chips")).toBeNull();
});
it("shows one kind of card from the sidebar, keeps it behind an open card, and Back leaves it", async () => {
  let told: SidebarCards | undefined;
  const Both = () => {
    const [cards, setCards] = useState<SidebarCards>();
    told = cards;
    return (
      <>
        <aside>
          <WalletSidebar cards={cards} />
        </aside>
        <WalletHome tellSidebar={setCards} />
      </>
    );
  };
  vi.mocked(state.repository.list).mockResolvedValue([
    passport,
    cardOf("gym", { name: "Gym", kind: "membership" }),
  ]);
  await state.refresh();
  await act(async () => root.render(<Both />));
  expect(told?.total).toBe(2);
  const links = () => [...document.querySelectorAll<HTMLAnchorElement>("aside nav a")];
  expect(links().map((link) => link.textContent?.trim())).toEqual([
    "All cards 2",
    "ID 1",
    "Memberships 1",
  ]);
  expect(links()[2]?.getAttribute("href")).toBe("/wallet?group=memberships");
  await act(async () => links()[2]?.click());
  expect(listed()).toEqual(["Gym"]);
  expect(links()[2]?.getAttribute("aria-current")).toBe("page");
  await press("Gym");
  expect(window.location.search).toBe("?group=memberships&card=gym.ttl");
  await press("Close");
  await vi.waitFor(() => expect(window.location.search).toBe("?group=memberships"));
  await act(async () => window.history.back());
  await vi.waitFor(() => expect(listed()).toHaveLength(2));
  await act(async () =>
    document
      .querySelector<HTMLAnchorElement>('aside a[href="/wallet?view=new"]')
      ?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true })),
  );
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain(
    "What would you like to add?",
  );
});
it("carries the keyboard into the reminder and back", async () => {
  await holding(passport);
  await press(passport.name);
  await press("Remind me to renew");
  expect(document.activeElement?.getAttribute("type")).toBe("date");
  await press("Cancel");
  expect(focused()?.trim()).toBe("Remind me to renew");
});
it("says what became of the reminder, and that a card shares its name", async () => {
  await holding(passport, cardOf("theirs", { name: ` ${passport.name.toUpperCase()}` }));
  await press(passport.name);
  const remind = async (outcome: Awaited<ReturnType<typeof addReminder>>) => {
    vi.mocked(addReminder).mockResolvedValueOnce(outcome);
    await press("Remind me to renew");
    await fill(`Add “Renew ${passport.name}” to Tasks for`, "2098-05-01");
    await press("Add");
  };
  await remind("moved");
  await says(
    `“Renew ${passport.name}” was already in your Tasks. It is now for ${longDate(new Date("2098-05-01"))}`,
  );
  expect(vi.mocked(addReminder).mock.lastCall?.slice(1)).toEqual([
    `Renew ${passport.name}`,
    "2098-05-01",
    session.webId,
    true,
  ]);
  await holding(passport);
  await remind("existing");
  await says(`“Renew ${passport.name}” is already in your Tasks for that day`);
  expect(vi.mocked(addReminder).mock.lastCall?.at(-1)).toBe(false);
});
// Each press used to add a step, so Back seemed to do nothing.
it("adds no step for Back when the kind shown is pressed again", async () => {
  await holding(passport, cardOf("gym", { name: "Gym", kind: "membership" }));
  const steps = window.history.length;
  await press("All 2");
  await press("All 2");
  expect(window.history.length).toBe(steps);
  await press("Memberships 1");
  await press("Memberships 1");
  expect(window.history.length).toBe(steps + 1);
  // A link to a card that has gone is another address, which All leaves.
  await act(async () => window.history.replaceState(null, "", "/wallet?card=gone.ttl"));
  await press("All 2");
  expect(window.location.search).toBe("");
});
// At 375 px an EAN in groups broke over two lines; `.wallet-show-number` in wallet.css.
it("shows a number of thirteen digits or more small enough for one line", async () => {
  const props = { close: vi.fn(), focusCard: vi.fn() };
  const long = async (identifier: string) => {
    await act(async () => root.render(<ShowMode item={{ ...passport, identifier }} {...props} />));
    return document.querySelector<HTMLElement>(".wallet-show-number")?.dataset.long;
  };
  expect(await long("2633 0055 5019 5")).toBe("true");
  expect(await long("2633005550195")).toBe("true");
  expect(await long("DEMO-GYM-108")).toBe("false");
});

const passBytes = (pass: Record<string, unknown>) =>
  zipSync({ "pass.json": strToU8(JSON.stringify(pass)) });
const concert = (name: string, more: Record<string, unknown> = {}) => ({
  organizationName: "Meadow Hall",
  relevantDate: "2099-05-04T19:30+01:00",
  eventTicket: { primaryFields: [{ key: "event", label: "Event", value: name }] },
  barcodes: [{ format: "PKBarcodeFormatQR", message: `T-${name}` }],
  ...more,
});
const passFile = (bytes: Uint8Array, name = "tickets.pkpass") =>
  new File([bytes as BlobPart], name);
const passInput = () =>
  document.querySelector<HTMLInputElement>(".wallet-pass-file input") as HTMLInputElement;
const choosePass = (file: File) =>
  act(async () => {
    const input = passInput();
    Object.defineProperty(input, "files", { configurable: true, value: [file] });
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
const keepsWhatIsSaved = () => {
  let count = 0;
  const save = vi.fn(async (data: Record<string, unknown>) => ({
    ...data,
    url: `https://pod.example/wallet/new-${++count}.ttl`,
    etag: '"v1"',
  }));
  state.repository.save = save as unknown as WalletState["repository"]["save"];
  return save;
};
const drop = (type: string, file: File | undefined, more: Record<string, unknown> = {}) =>
  act(async () => {
    const event = new Event(type, { bubbles: true, cancelable: true });
    Object.assign(event, {
      dataTransfer: { types: ["Files"], files: file ? [file] : [] },
      ...more,
    });
    document.body.dispatchEvent(event);
  });

it("fills a ticket in from its pass file, to look over before it is added", async () => {
  serveZxing();
  const save = keepsWhatIsSaved();
  await act(async () => root.render(<Page />));
  await press("New card");
  await choosePass(passFile(strToU8("not a pass")));
  await says("This isn't a pass file Wallet can read");
  await choosePass(passFile(passBytes(concert("Lark Quartet", { voided: true }))));
  await says("Filled in from the pass. Look it over, then add it.");
  expect(document.body.textContent).toContain("Whoever issued this pass has cancelled it.");
  expect(field("Name for this card").value).toBe("Lark Quartet");
  expect(field("Date").value).toBe("2099-05-04");
  expect(field("With").value).toBe("Meadow Hall");
  // Nothing typed yet, so closing asks nothing.
  expect(leavingNeedsWarning()).toBe(false);
  await fill("Name for this card", "Quartet with Bo");
  expect(leavingNeedsWarning()).toBe(true);
  await press("Add to wallet");
  await says("Added “Quartet with Bo”");
  expect(savedCard(save)).toMatchObject({
    kind: "ticket",
    code: "qrCode:T-Lark Quartet",
    notes: "Time: 19:30",
  });
});
it("adds the passes chosen from a file of several, and carries on where a save failed", async () => {
  const save = keepsWhatIsSaved();
  await act(async () => root.render(<Page />));
  await act(async () => {
    await state.save({ ...passport, name: "Kept", code: "qrCode:T-Two" } as never);
  });
  save.mockClear();
  await press("New card");
  await choosePass(
    passFile(
      zipSync({
        "a.pkpass": passBytes(concert("One")),
        "b.pkpass": passBytes(concert("Two")),
        "c.pkpass": passBytes(concert("Three", { barcodes: [{ format: "Odd", message: "x" }] })),
        "d.pkpass": passBytes(concert("Four")),
      }),
      "all.pkpasses",
    ),
  );
  await says("Add these passes");
  const boxes = () => [...document.querySelectorAll<HTMLInputElement>(".wallet-passes input")];
  expect(boxes().map((box) => box.checked)).toEqual([true, false, true, true]);
  expect(document.body.textContent).toContain("“Kept” in your wallet already has this code.");
  expect(document.body.textContent).toContain("Wallet couldn't copy the code on this pass");
  await act(async () => boxes()[3]?.click());
  await act(async () => boxes()[1]?.click());
  await act(async () => boxes()[1]?.click());
  save.mockImplementationOnce(async (data) => ({
    ...data,
    url: "https://pod.example/1",
    etag: "1",
  }));
  save.mockRejectedValueOnce(new Error("offline"));
  await press("Add 2 cards");
  await says("Added 1 so far. Couldn't save the rest.");
  expect(boxes()[0]?.disabled).toBe(true);
  await press("Add 1 card");
  await says("Added 2 cards");
  expect(save.mock.calls.map(([data]) => data.name)).toEqual(["One", "Three", "Three"]);
  expect(document.querySelector('[role="dialog"]')).toBeNull();
});
it("a refused pass says who needs access, keeps the selection and retries only the rest", async () => {
  const save = keepsWhatIsSaved();
  await act(async () => root.render(<Page />));
  await press("New card");
  await choosePass(
    passFile(
      zipSync({
        "a.pkpass": passBytes(concert("One")),
        "b.pkpass": passBytes(concert("Two")),
      }),
      "all.pkpasses",
    ),
  );
  await says("Add these passes");
  save.mockImplementationOnce(async (data) => ({
    ...data,
    url: "https://pod.example/1",
    etag: "1",
  }));
  save.mockRejectedValueOnce({ status: 403 });
  await press("Add 2 cards");
  expect(document.querySelector('.wallet-form [role="alert"]')?.textContent).toContain(
    "Added 1 so far. You don't have access",
  );
  await press("Add 1 card");
  await says("Added 2 cards");
  expect(save.mock.calls.map(([data]) => data.name)).toEqual(["One", "Two", "Two"]);
});
it("takes a pass dropped on the page, and says so when it is something else", async () => {
  serveZxing();
  await act(async () => root.render(<Page />));
  await drop("dragover", undefined);
  expect(document.querySelector(".wallet-drop")).not.toBeNull();
  await drop("dragleave", undefined, { relatedTarget: document.body });
  expect(document.querySelector(".wallet-drop")).not.toBeNull();
  await drop("dragleave", undefined, { relatedTarget: null });
  expect(document.querySelector(".wallet-drop")).toBeNull();
  await drop("drop", new File(["x"], "photo.png"));
  await says("Only pass files (.pkpass) can be dropped here.");
  await drop("drop", passFile(passBytes(concert("Lark Quartet"))));
  await says("Filled in from the pass.");
  expect(field("Name for this card").value).toBe("Lark Quartet");
  await press("Cancel");
  await vi.waitFor(() => expect(document.querySelector('[role="dialog"]')).toBeNull());
  // The next new card starts empty.
  await press("New card");
  await says("What would you like to add?");
  expect(document.body.textContent).not.toContain("Filled in from the pass.");
});
it("offers a pass file first in an empty wallet", async () => {
  serveZxing();
  state.repository.list = vi.fn(async () => []);
  await state.refresh();
  await act(async () => root.render(<Page />));
  await choosePass(passFile(passBytes(concert("Lark Quartet"))));
  await says("Filled in from the pass.");
});
it("fills a ticket in from a scanned boarding pass, and leaves what was typed", async () => {
  serveZxing();
  await act(async () => root.render(<ItemForm type={ofType("ticket")} close={vi.fn()} />));
  await fill("Name for this card", "Lisbon with Bo");
  const code = `pdf417:M1${"WILDER/ALICE MRS".padEnd(20)}EQX7RTP LHRLISEX 0204 018Y012A0042 100`;
  await choosePhoto("From a photo", { state: "found", code });
  expect(document.body.textContent).toContain("added, and what it says filled in below.");
  expect(field("Name for this card").value).toBe("Lisbon with Bo");
  expect(field("Booking reference").value).toBe("QX7RTP");
  expect(field("Name on the card").value).toBe("Alice Wilder");
  expect(field("Date").value).toMatch(/-01-18$/);
  expect(field("Notes").value).toBe("Flight: EX 204\nSeat: 12A");
});
it("takes back each of several deletes, the latest first by keyboard", async () => {
  state.repository.list = vi.fn(async () => [item, passport]);
  await state.refresh();
  await act(async () => root.render(<Page />));
  for (const { name } of [item, passport]) {
    await press(name);
    await press("Delete");
    await says(`Deleted “${name}”`);
  }
  expect(document.body.textContent).toContain(`Deleted “${item.name}”`);
  const undo = () =>
    act(async () =>
      document.dispatchEvent(
        new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true, cancelable: true }),
      ),
    );
  await undo();
  expect(state.getSnapshot().items).toEqual([passport]);
  await vi.waitFor(() =>
    expect(document.body.textContent).not.toContain(`Deleted “${passport.name}”`),
  );
  await undo();
  expect(state.getSnapshot().items).toEqual([passport, item]);
  await vi.waitFor(() => expect(document.body.textContent).not.toContain("Deleted “"));
});

it("keeps what is typed while a photo is still being looked through", async () => {
  serveZxing();
  await act(async () => root.render(<ItemForm type={ofType("ticket")} close={vi.fn()} />));
  let answer = (_found: Found) => {};
  vi.mocked(readCode).mockReturnValueOnce(
    new Promise((resolve) => {
      answer = resolve;
    }),
  );
  await choosePhoto("From a photo", { state: "none" });
  await fill("Booking reference", "MINE");
  const code = `pdf417:M1${"WILDER/ALICE".padEnd(20)}EQX7RTP LHRLISEX 0204 018Y012A0042 100`;
  await act(async () => answer({ state: "found", code }));
  expect(field("Booking reference").value).toBe("MINE");
  expect(field("Name on the card").value).toBe("Alice Wilder");
});
it("lists a pass whose day doesn't exist without one, and offers no kind while it reads", async () => {
  await act(async () => root.render(<Page />));
  await press("New card");
  const odd = { relevantDate: "2026-02-30T10:00Z" };
  const reading = choosePass(
    passFile(
      zipSync({
        "a.pkpass": passBytes(concert("One", odd)),
        "b.pkpass": passBytes(concert("Two")),
      }),
      "all.pkpasses",
    ),
  );
  expect(button("PassportNumber, country and expiry").disabled).toBe(true);
  await reading;
  await says("Add these passes");
  expect(document.querySelectorAll(".wallet-passes li")[0]?.textContent).toBe("One");
});
it("still says what was added when Back closes the list during the save", async () => {
  const save = keepsWhatIsSaved();
  await act(async () => root.render(<Page />));
  await press("New card");
  await choosePass(
    passFile(
      zipSync({ "a.pkpass": passBytes(concert("One")), "b.pkpass": passBytes(concert("Two")) }),
      "all.pkpasses",
    ),
  );
  await says("Add these passes");
  let land = () => {};
  save.mockImplementationOnce(
    (data) =>
      new Promise((resolve) => {
        land = () => resolve({ ...data, url: "https://pod.example/1.ttl", etag: "1" });
      }),
  );
  await press("Add 2 cards");
  await act(async () => window.history.back());
  await vi.waitFor(() => expect(document.querySelector('[role="dialog"]')).toBeNull());
  await act(async () => land());
  await says("Added 2 cards");
});
it("never lets the browser leave for a file dropped while a form is open", async () => {
  await act(async () => root.render(<Page />));
  await press("New card");
  const dropped = new Event("drop", { bubbles: true, cancelable: true });
  Object.assign(dropped, { dataTransfer: { types: ["Files"], files: [] } });
  document.body.dispatchEvent(dropped);
  expect(dropped.defaultPrevented).toBe(true);
  // The box for a pass file takes one by itself.
  const onBox = new Event("drop", { bubbles: true, cancelable: true });
  Object.assign(onBox, { dataTransfer: { types: ["Files"], files: [] } });
  passInput().dispatchEvent(onBox);
  expect(onBox.defaultPrevented).toBe(false);
});

// A button's tooltip measures itself, which jsdom can't.
const tooltips = () =>
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
const rows = () =>
  [...document.querySelectorAll(".wallet-arrange li b")].map((element) => element.textContent);
const three = ["Alpha", "Beta", "Gamma"].map((name) =>
  cardOf(name, { name, kind: "membership", identifier: undefined }),
);
it("puts the cards in the order their owner wants, and keeps the keyboard on the card", async () => {
  tooltips();
  await holding(...three, cardOf("z", { name: "Zeta", kind: "ticket", favourite: true }));
  const arrange = vi.spyOn(state, "arrange").mockResolvedValue();
  await press("Arrange");
  expect(rows()).toEqual(["Zeta", "Alpha", "Beta", "Gamma"]);
  await press("Move Gamma up");
  expect(rows()).toEqual(["Zeta", "Alpha", "Gamma", "Beta"]);
  expect(document.activeElement).toBe(button("Move Gamma up"));
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Gamma, 2 of 3");
  // Never above a favourite.
  await press("Move Gamma to the top");
  await press("Move Gamma up");
  expect(rows()).toEqual(["Zeta", "Gamma", "Alpha", "Beta"]);
  await press("Move Gamma down");
  await press("Move Gamma to the top");
  await press("Save order");
  expect(
    arrange.mock.calls[0]?.[0].map(({ item: { name }, position }) => [name, position]),
  ).toEqual([
    ["Gamma", 1],
    ["Alpha", 2],
    ["Beta", 3],
  ]);
  await vi.waitFor(() => expect(focused()?.trim()).toBe("Arrange"));
});
it("goes back to the usual order, and saves nothing on Cancel", async () => {
  tooltips();
  await holding(...three.map((entry, index) => ({ ...entry, position: 3 - index })));
  expect(listed()).toEqual(["Gamma", "Beta", "Alpha"]);
  const arrange = vi.spyOn(state, "arrange").mockResolvedValue();
  await press("Arrange");
  await press("Back to the usual order");
  expect(rows()).toEqual(["Alpha", "Beta", "Gamma"]);
  expect(() => button("Back to the usual order")).toThrow();
  await press("Cancel");
  expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain(
    "Discard this order?",
  );
  expect(leavingNeedsWarning()).toBe(true);
  await press("Discard");
  await vi.waitFor(() => expect(document.querySelector('[role="dialog"]')).toBeNull());
  expect(arrange).not.toHaveBeenCalled();
});
it("offers no order of one card, or of a part of them", async () => {
  await holding(three[0] as WalletRecord);
  expect(() => button("Arrange")).toThrow();
  await holding(...three, passport);
  expect(button("Arrange")).toBeTruthy();
  await act(async () => window.history.replaceState(null, "", "/wallet?q=Alpha"));
  expect(() => button("Arrange")).toThrow();
});
it("keeps a card's place when the card is edited", async () => {
  const placed = { ...passport, position: 4 };
  const save = vi.spyOn(state, "save").mockResolvedValue(placed);
  await act(async () => root.render(<ItemForm item={placed} close={vi.fn()} />));
  await fill("Notes", "Changed");
  await press("Save changes");
  expect(save.mock.calls[0]?.[0]).toMatchObject({ notes: "Changed", position: 4 });
});
it("offers a ticket to Calendar, and no card that isn't for one day", async () => {
  await holding(
    cardOf("t", { name: "Play", kind: "ticket", expires: day(3) }),
    cardOf("gym", { name: "Gym", kind: "membership", identifier: "GYM108" }),
  );
  await press("Play");
  expect(button("Add to calendar")).toBeTruthy();
  await press("Close");
  await press("Gym");
  expect(() => button("Add to calendar")).toThrow();
});
// Each drag left its listeners behind when a second finger took another card.
it("moves one card at a time, with the pointer that took it", async () => {
  tooltips();
  await holding(...three);
  await press("Arrange");
  const list = document.querySelectorAll<HTMLElement>(".wallet-arrange li");
  list.forEach((row, index) => {
    row.getBoundingClientRect = () => ({ top: index * 50, height: 50 }) as DOMRect;
  });
  const point = (target: EventTarget, type: string, pointerId: number, clientY = 0) =>
    act(async () => {
      const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientY, button: 0 });
      target.dispatchEvent(Object.assign(event, { pointerId }));
    });
  const grip = (index: number) => list[index]?.querySelector(".wallet-grip") as Element;
  await point(grip(0), "pointerdown", 1, 25);
  await point(grip(2), "pointerdown", 2, 125);
  await point(window, "pointermove", 2, 0);
  await point(window, "pointerup", 2, 0);
  expect(rows()).toEqual(["Alpha", "Beta", "Gamma"]);
  await point(window, "pointermove", 1, 90);
  expect(list[0]?.style.order).toBe("1");
  await point(window, "pointerup", 1, 90);
  expect(rows()).toEqual(["Beta", "Alpha", "Gamma"]);
  // A call or a gesture of the phone takes the finger away: nothing moves.
  await point(grip(0), "pointerdown", 3, 25);
  await point(window, "pointermove", 3, 140);
  await point(window, "pointercancel", 3, 140);
  await point(window, "pointermove", 3, 140);
  await point(window, "pointerup", 3, 140);
  expect(rows()).toEqual(["Beta", "Alpha", "Gamma"]);
  expect(document.querySelector("[data-dragged]")).toBeNull();
});

it("offers a back only for a photo and keeps both pictures when they can't be joined", async () => {
  const save = vi.spyOn(state, "save").mockResolvedValue(passport);
  await act(async () => root.render(<ItemForm type={ofType("insurance")} close={vi.fn()} />));
  await fill("Name for this card", "Outdoors");
  expect(document.body.textContent).not.toContain("Add back photo");
  await choosePhoto("Choose a file", { state: "none" });
  await choosePhoto("Add back photo", { state: "none" });
  expect(document.body.textContent).toMatch(/Front[\s\S]*card\.png[\s\S]*Back[\s\S]*card\.png/);
  await press("Add to wallet");
  expect(alertText()).toMatch(/join these photos/);
  expect(save).not.toHaveBeenCalled();
  expect(field("Name for this card").value).toBe("Outdoors");
  await press("Remove back");
  await press("Add to wallet");
  expect(save.mock.calls[0]?.[2]).toMatchObject({ name: "card.png", type: "image/png" });
});
it("locks changes while a save is pending and keeps the form after a failure", async () => {
  const pending = Promise.withResolvers<WalletRecord>();
  vi.spyOn(state, "save").mockReturnValue(pending.promise);
  const close = vi.fn();
  await act(async () => root.render(<ItemForm type={ofType("passport")} close={close} />));
  await fill("Passport number", "KEEP");
  await act(async () => button("Add to wallet").click());
  expect(document.querySelector("form.wallet-form")?.getAttribute("aria-busy")).toBe("true");
  expect(field("Passport number").matches(":disabled, [inert] *")).toBe(true);
  await press("Cancel");
  await press("Change");
  expect(close).not.toHaveBeenCalled();
  expect(document.querySelector('[role="alertdialog"]')).toBeNull();
  await act(async () => pending.reject(new Error("offline")));
  expect(field("Passport number").matches(":disabled, [inert] *")).toBe(false);
  expect(field("Passport number").value).toBe("KEEP");
  expect(alertText()).toContain("Couldn't save");
});

it("links a helpline, email address and web page in the original note without sending the card anywhere", async () => {
  const notes = "Help +44 (0)20 7946 0001\nclaims@example.org or https://cover.example.org/help.";
  const insurance = { ...passport, kind: "insurance" as const, notes };
  vi.mocked(state.repository.list).mockResolvedValueOnce([insurance]);
  await state.refresh();
  await act(async () => root.render(<WalletHome />));
  await press(insurance.name);
  const block = document.querySelector(".wallet-fields [data-wide=true] dd");
  expect(block?.textContent).toBe(notes);
  const links = [...(block?.querySelectorAll("a") ?? [])];
  expect(links.map((a) => a.getAttribute("href"))).toEqual([
    "tel:+442079460001",
    "mailto:claims@example.org",
    "https://cover.example.org/help",
  ]);
  expect(links[2]?.rel).toContain("noreferrer");
});

it("keeps ticket details and Notes in sync without overwriting other lines on the card", async () => {
  const save = vi.spyOn(state, "save").mockResolvedValue(passport);
  const trip = {
    ...passport,
    kind: "ticket" as const,
    notes: "Bring ID\nDeparts: 2027-02-03 9:05\nGate: G7\nSeat: 2B\nContact: Sam",
  };
  await act(async () => root.render(<ItemForm item={trip} close={vi.fn()} />));
  expect(field("Time").value).toBe("09:05");
  expect(field("Seat").value).toBe("2B");
  expect(field("Gate").value).toBe("G7");
  await fill("Time", "06:30");
  await fill("Seat", "15 C");
  await fill("Gate", "");
  expect(field("Notes").value).toBe(
    "Bring ID\nDeparts: 2027-02-03 06:30\nSeat: 15 C\nContact: Sam",
  );
  await fill("Notes", `${field("Notes").value}\nGate: West 4`);
  expect(field("Gate").value).toBe("West 4");
  await press("Save changes");
  expect(savedCard(save).notes).toBe(
    "Bring ID\nDeparts: 2027-02-03 06:30\nSeat: 15 C\nContact: Sam\nGate: West 4",
  );
});

it("offers EAN only for a matching number, and switches only when asked", async () => {
  serveZxing();
  const save = vi.spyOn(state, "save").mockResolvedValue(passport);
  await act(async () => root.render(<ItemForm type={ofType("loyalty")} close={vi.fn()} />));
  await fill("Card number", "2633 0055 5019 4");
  expect(document.body.textContent).not.toContain("Use EAN barcode");
  await fill("Card number", "2633 0055 5019 5");
  expect(field("What it holds")).toBeNull();
  await press("Use EAN barcode");
  expect(field("Kind of code").value).toBe("ean");
  expect(field("What it holds").value).toBe("2633005550195");
  await drawn("EAN barcode");
  await press("Add to wallet");
  expect(savedCard(save)).toMatchObject({
    code: "barcodeEAN:2633005550195",
    identifier: "2633 0055 5019 5",
  });
});

const chooseCredential = (contents: Promise<ArrayBuffer>) =>
  act(async () => {
    const input = document.querySelector<HTMLInputElement>('.wallet-file input[type="file"]');
    if (!input) throw new Error("The credential file button did not open.");
    Object.defineProperty(input, "files", {
      value: [{ size: 42, arrayBuffer: () => contents }],
      configurable: true,
    });
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
const credentialBytes = (value: string) => new TextEncoder().encode(value).buffer;
const pasteLabel = "Or paste its text";
it("keeps the latest pasted credential when a slow file arrives", async () => {
  await act(async () => root.render(<ItemForm type={ofType("credential")} close={vi.fn()} />));
  const delayed = Promise.withResolvers<ArrayBuffer>();
  await chooseCredential(delayed.promise);
  await fill(pasteLabel, "I chose to paste this instead");
  await act(async () => delayed.resolve(credentialBytes("Too late")));
  expect(field(pasteLabel).value).toBe("I chose to paste this instead");
  expect(document.querySelector('[role="alertdialog"]')).toBeNull();
  expect(button("Add to wallet").disabled).toBe(false);
});
it("uses the last credential file selected even if it loads first and waits to save it", async () => {
  await act(async () => root.render(<ItemForm type={ofType("credential")} close={vi.fn()} />));
  const delayed = Promise.withResolvers<ArrayBuffer>();
  await chooseCredential(delayed.promise);
  expect(button("Add to wallet").disabled).toBe(true);
  await chooseCredential(Promise.resolve(credentialBytes("The new one")));
  await act(async () => delayed.resolve(credentialBytes("An earlier file")));
  expect(field(pasteLabel).value).toBe("The new one");
  expect(button("Add to wallet").disabled).toBe(false);
  expect(document.querySelector('[role="alertdialog"]')).toBeNull();
});
it("asks before replacing pasted text or leaving an unfinished credential for the picker", async () => {
  const close = vi.fn();
  await act(async () => root.render(<ItemForm type={ofType("credential")} close={close} />));
  await fill(pasteLabel, "My own paste");
  await fill("Name for this card (optional)", "My course");
  await chooseCredential(Promise.resolve(credentialBytes("Another one")));
  await press("Keep editing");
  expect(field(pasteLabel).value).toBe("My own paste");
  await chooseCredential(Promise.resolve(credentialBytes("Another one")));
  await press("Replace text");
  expect(field(pasteLabel).value).toBe("Another one");
  await press("Back");
  await press("Keep editing");
  expect(field(pasteLabel).value).toBe("Another one");
  expect(field("Name for this card (optional)").value).toBe("My course");
  await press("Back");
  await press("Discard");
  expect(document.querySelector(".wallet-picker")).not.toBeNull();
  expect(close).not.toHaveBeenCalled();
});
it("keeps an unsaved ordinary card until the switch to a credential is confirmed", async () => {
  const close = vi.fn();
  await act(async () => root.render(<ItemForm type={ofType("membership")} close={close} />));
  await fill("Name for this card", "Football club");
  await press("Change");
  const credential = () =>
    act(async () => {
      [...document.querySelectorAll<HTMLButtonElement>(".wallet-picker button")]
        .find((b) => b.textContent?.startsWith("Digital credential"))
        ?.click();
    });
  await credential();
  await press("Keep editing");
  expect(field("Name for this card").value).toBe("Football club");
  await credential();
  await press("Discard");
  expect(field(pasteLabel).value).toBe("");
  await press("Back");
  expect(document.querySelector(".wallet-picker")).not.toBeNull();
  expect(close).not.toHaveBeenCalled();
});

it("archives locally, silences the list alert, finds the card and brings it back", async () => {
  const card = cardOf("gym", { name: "Gym", kind: "membership", expires: day(2) });
  const save = vi.fn();
  state.repository.save = save;
  await holding(card);
  const alerts = () => document.querySelector('[aria-label="Expiring soon"]');
  const archive = () => document.querySelector<HTMLDetailsElement>(".wallet-archive");
  expect(alerts()?.textContent).toContain("Gym");
  await press("Gym");
  await press("Archive on this device");
  await press("Close");
  await vi.waitFor(() => expect(focused()).toBe("Archive (1)"));
  expect(alerts()).toBeNull();
  expect(archive()?.open).toBe(false);
  await act(async () => window.history.replaceState(null, "", "/wallet?q=gym"));
  expect(archive()?.open).toBe(true);
  expect(archive()?.querySelector("article h2")?.textContent).toBe("Gym");
  await press("Gym");
  await press("Return to Wallet");
  await press("Close");
  await vi.waitFor(() => expect(focused()).toBe("Gym"));
  expect(archive()).toBeNull();
  await act(async () => window.history.replaceState(null, "", "/wallet"));
  expect(alerts()?.textContent).toContain("Gym");
  expect(save).not.toHaveBeenCalled();
  expect(state.repository.remove).not.toHaveBeenCalled();
});
it("reports a failed archive without hiding the card", async () => {
  await holding(passport);
  await press(passport.name);
  const write = vi.spyOn(Storage.prototype, "setItem").mockImplementationOnce(() => {
    throw new Error("blocked");
  });
  try {
    await press("Archive on this device");
    expect(document.querySelector('[role="dialog"] [role="alert"]')?.textContent).toContain(
      "Couldn't change the archive",
    );
    expect(button("Archive on this device")).toBeDefined();
    expect(document.querySelector(".wallet-archive")).toBeNull();
  } finally {
    write.mockRestore();
  }
});
