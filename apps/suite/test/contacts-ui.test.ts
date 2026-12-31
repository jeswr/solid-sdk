// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra

import { createElement, type ReactNode, useSyncExternalStore } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { appQueueItems } from "../src/shell/lib/app-queues";
import { ShortcutsProvider } from "../src/shell/shortcuts/provider";
import { act, click, h, key, mount } from "./drive-ui-dom";
import { handOver } from "./helpers/hand-over";

const env = vi.hoisted(() => ({
  href: "/contacts",
  left: [] as string[],
  width: 1280,
  state: {} as object,
  listeners: new Set<() => void>(),
  refresh: async () => {},
  push: (href: string) => {
    env.href = href;
    for (const listener of env.listeners) listener();
  },
}));
vi.mock("next/navigation", () => {
  const useLocation = () =>
    useSyncExternalStore(
      (listener) => {
        env.listeners.add(listener);
        return () => env.listeners.delete(listener);
      },
      () => env.href,
    );
  return {
    usePathname: () => useLocation().split("?")[0],
    useSearchParams: () => new URLSearchParams(useLocation().split("?")[1]),
    useRouter: () => ({ push: env.push, replace: env.push }),
  };
});
vi.mock("next/link", () => ({
  default: ({
    href,
    children,
    onClick,
    prefetch,
    ...props
  }: {
    href: string;
    prefetch?: boolean;
    children: ReactNode;
    onClick?: (event: React.MouseEvent<HTMLAnchorElement>) => void;
  }) =>
    createElement(
      "a",
      {
        ...props,
        href,
        "data-prefetch": prefetch === false ? "off" : undefined,
        onClick: (event: React.MouseEvent<HTMLAnchorElement>) => {
          onClick?.(event);
          if (!event.defaultPrevented) {
            event.preventDefault();
            // Another app's page: noted, and the test stays in Contacts.
            if (href.startsWith("/contacts")) env.push(href);
            else env.left.push(href);
          }
        },
      },
      children,
    ),
}));
vi.mock("@/lib/session/pod-session", () => ({
  PodSessionProvider: ({ children }: { children: ReactNode }) => children,
  usePodSessionState: () => env.state,
}));
vi.mock(
  "@/components/interim-shell/suite-frame",
  async () => import("../src/components/interim-shell/suite-frame"),
);
vi.mock("@jeswr/suite-ui", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  Toaster: () => null,
  toast: Object.assign(vi.fn(), { error: vi.fn() }),
}));

import { toast } from "@jeswr/suite-ui";
import { Store } from "n3";
import { ContactDuplicates } from "../src/apps/contacts/components/contact-duplicates";
import { ContactEditor } from "../src/apps/contacts/components/contact-form";
import { ContactImport } from "../src/apps/contacts/components/contact-import";
import { insideStorage } from "../src/apps/contacts/components/contact-profile";
import { ContactsApp } from "../src/apps/contacts/components/contacts-app";
import {
  buildAddressBook,
  type ContactData,
  discoverContacts,
  registerAddressBook,
} from "../src/apps/contacts/lib/model";
import { ContactsModel } from "../src/apps/contacts/lib/model/book";
import { useAddressBook } from "../src/apps/contacts/state/contacts-context";
import {
  decodeContactRef,
  displayPhone,
  readStars,
  starsKey,
} from "../src/apps/contacts/state/data";
import { ContactsOutbox, contactsOutboxKey } from "../src/apps/contacts/state/outbox";
import { readUsage, usageKey } from "../src/apps/contacts/state/usage";
import { MailClient } from "../src/apps/mail/lib/client";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { buildDemoSeed, DEMO_ROOT, DEMO_WEBID } from "../src/lib/demo-pod/seed";
import { seedContacts } from "../src/lib/demo-pod/seed-contacts";

beforeEach(() => {
  vi.stubGlobal("HTMLFormElement", window.HTMLFormElement);
  vi.stubGlobal("DocumentFragment", window.DocumentFragment);
  vi.stubGlobal("HTMLOptionElement", window.HTMLOptionElement);
  env.href = "/contacts";
  env.left = [];
  env.width = 1280;
  env.listeners.clear();
  // Next.js keeps its own location in step with these.
  const go = (_state: unknown, _title: string, href?: string | URL | null) => env.push(`${href}`);
  vi.spyOn(window.history, "pushState").mockImplementation(go);
  vi.spyOn(window.history, "replaceState").mockImplementation(go);
  localStorage.clear();
  vi.clearAllMocks();
  const media = (query: string) => ({
    matches: query.includes("min-width")
      ? env.width >= Number(/\d+/.exec(query)?.[0])
      : query.includes("max-width")
        ? env.width <= Number(/\d+/.exec(query)?.[0])
        : false,
    addEventListener() {},
    removeEventListener() {},
  });
  Object.defineProperty(window, "matchMedia", { configurable: true, value: media });
  vi.stubGlobal("matchMedia", media);
  Object.defineProperty(HTMLElement.prototype, "offsetHeight", {
    configurable: true,
    get() {
      return this.classList.contains("suite-table-viewport") ? 620 : 36;
    },
  });
  Object.defineProperty(HTMLElement.prototype, "offsetWidth", {
    configurable: true,
    get() {
      return 800;
    },
  });
  Object.defineProperty(HTMLElement.prototype, "clientWidth", {
    configurable: true,
    get() {
      return 800;
    },
  });
  HTMLElement.prototype.scrollTo = function (options?: ScrollToOptions | number) {
    if (typeof options === "object") this.scrollTop = options.top ?? 0;
  };
});
async function settle(test: () => void) {
  for (let i = 0; i < 100; i++) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
    try {
      test();
      return;
    } catch (error) {
      if (i === 99) throw error;
    }
  }
}
function ContactRoute() {
  env.refresh = useAddressBook().retry;
  const href = useSyncExternalStore(
    (listener) => {
      env.listeners.add(listener);
      return () => {
        env.listeners.delete(listener);
      };
    },
    () => env.href,
  ).split("?")[0];
  if (href === "/contacts/new") return h(ContactEditor);
  if (href === "/contacts/import") return h(ContactImport);
  if (href === "/contacts/duplicates") return h(ContactDuplicates);
  const edit = /^\/contacts\/c\/([^/]+)\/edit$/.exec(href ?? "");
  return edit ? h(ContactEditor, { contactRef: edit[1] as string }) : null;
}
async function fill(input: HTMLInputElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
}
async function setup(
  count = 40,
  transform: (files: Awaited<ReturnType<typeof buildDemoSeed>>) => typeof files = (files) => files,
) {
  const files = transform(await buildDemoSeed(1000));
  const seed =
    count === 40
      ? files
      : await seedContacts(
          files.filter((file) => !file.path.startsWith("contacts")),
          1000,
          count,
        );
  const pod = createDemoPod({ root: DEMO_ROOT, seed });
  const fetch = vi.fn(pod.fetch);
  env.state = {
    status: "ready",
    session: {
      mode: "demo",
      webId: DEMO_WEBID,
      storageUrl: DEMO_ROOT,
      displayName: "Alice",
      fetch,
      subscribe: pod.subscribe,
      reset: async () => {},
    },
  };
  const view = await mount(h(ContactsApp, null, h(ContactRoute)));
  await settle(() => expect(view.host.querySelector("[data-collection-item]")).not.toBeNull());
  return { ...view, fetch };
}
// AUTHORED-BY Claude Opus 5.5
/** The virtual list scrolls a re-ordered view through the jsdom window's own frame clock. */
function withFrames() {
  const view = self as unknown as {
    requestAnimationFrame?: unknown;
    cancelAnimationFrame?: unknown;
  };
  const had = "requestAnimationFrame" in view;
  view.requestAnimationFrame ??= (callback: FrameRequestCallback) => setTimeout(callback, 0);
  view.cancelAnimationFrame ??= (id: number) => clearTimeout(id);
  return () => {
    if (!had) {
      delete view.requestAnimationFrame;
      delete view.cancelAnimationFrame;
    }
  };
}
function findRow(host: HTMLElement, name: string) {
  const element = [...host.querySelectorAll<HTMLElement>("[data-collection-item]")].find(
    (row) => row.getAttribute("aria-label") === name,
  );
  if (!element) throw new Error(`Missing row ${name}`);
  return element;
}
function button(host: ParentNode, text: string) {
  const result = [...host.querySelectorAll<HTMLButtonElement>("button")].find(
    (b) => b.textContent === text,
  );
  if (!result) throw new Error(`Missing button ${text}`);
  return result;
}

/** Opens a menu with the keyboard, as its trigger allows without a pointer. */
async function menu(trigger: Element | null | undefined) {
  if (!trigger) throw new Error("Missing menu trigger");
  await act(async () => (trigger as HTMLElement).focus());
  await key(trigger, "Enter");
  const open = document.querySelector('[role="menu"]');
  if (!open) throw new Error("The menu did not open");
  return open;
}
function menuItem(text: string) {
  const item = [...document.querySelectorAll('[role^="menuitem"]')].find(
    (element) => element.textContent === text,
  );
  if (!item) throw new Error(`Missing menu item ${text}`);
  return item;
}
/** The latest toast with this text; `undo` presses its action. */
function shownToast(text: string) {
  const call = vi.mocked(toast).mock.calls.findLast((entry) => entry[0] === text);
  const action = call?.[1]?.action;
  return {
    shown: call !== undefined,
    undo: async () => {
      if (!action || typeof action !== "object" || !("onClick" in action))
        throw new Error(`No action on ${text}`);
      const view = await mount(h("button", { onClick: action.onClick }, "Undo"));
      await click(button(view.host, "Undo"));
      await view.unmount();
    },
  };
}
describe("Contacts rendered behavior with the existing Drive DOM harness", () => {
  it("previews a file handed over by Connect, and adds nothing yet", async () => {
    await handOver(
      "contacts",
      new File(["BEGIN:VCARD\r\nVERSION:3.0\r\nFN:Newly Met\r\nEND:VCARD\r\n"], "all.vcf"),
    );
    const view = await setup();
    await act(async () => env.push("/contacts/import"));
    await settle(() => expect(view.host.textContent).toContain("Newly Met"));
    expect(button(view.host, "Import 1 contact")).toBeDefined();
    expect(view.fetch.mock.calls.some(([, init]) => init?.method === "PUT")).toBe(false);
    // The preview ends with the account: it must not reach another one, or come back later.
    const alice = env.state as { session: object };
    for (const session of [
      { ...alice.session, webId: "https://bob.example/card#me" },
      alice.session,
    ]) {
      env.state = { ...alice, session };
      await view.render(h(ContactsApp, null, h(ContactRoute)));
    }
    await settle(() =>
      expect(view.host.querySelector(".con-wizard h2")?.textContent).toBe("Choose a source"),
    );
    expect(view.host.textContent).not.toContain("Newly Met");
    await view.unmount();
  });
  it("shows the copy saved on this device when the pod can't be reached, and Try again returns to it", async () => {
    // AUTHORED-BY Claude Opus 5.5
    const view = await setup();
    // ContactRoute captures the provider's refresh action when a child route is mounted.
    await act(async () => env.push("/contacts/import"));
    await act(async () => env.push("/contacts"));
    const workingFetch = view.fetch.getMockImplementation();
    if (!workingFetch) throw new Error("Missing pod transport");
    view.fetch.mockRejectedValue(
      new TypeError("Failed to fetch", { cause: "private transport details" }),
    );
    // The copy stands in only for a network failure while the device reports itself offline.
    const onLine = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    await act(async () => env.refresh());
    const notice = view.host.querySelector('[aria-label="Offline copy"]') as HTMLElement;
    expect(notice.textContent).toContain(
      "You're offline. These are the contacts saved on this device.",
    );
    expect(view.host.textContent).not.toContain("private transport details");
    expect(view.host.querySelector('.con-list [role="alert"]')).toBeNull();
    expect(findRow(view.host, "Ada Fern")).not.toBeNull();
    expect(view.host.querySelector(".con-list-heading")?.textContent).toContain("40 contacts");
    view.fetch.mockImplementation(workingFetch);
    onLine.mockRestore();
    await click(button(notice, "Try again"));
    await settle(() => expect(view.host.querySelector('[aria-label="Offline copy"]')).toBeNull());
    expect(findRow(view.host, "Ada Fern")).not.toBeNull();
    await view.unmount();
  });

  it("says when only part of an import could be undone, and undoes the rest", async () => {
    const view = await setup();
    await act(async () => env.push("/contacts/import"));
    const file = view.host.querySelector('input[type="file"]') as HTMLInputElement;
    const csv = "Name\nNew One\nNew Two\nNew Three\n";
    Object.defineProperty(file, "files", {
      configurable: true,
      value: [new File([csv], "people.csv", { type: "text/csv" })],
    });
    await act(async () => void file.dispatchEvent(new Event("change", { bubbles: true })));
    const page = view.host.querySelector(".con-wizard") as HTMLElement;
    const starting = (text: string) =>
      [...page.querySelectorAll("button")].find((item) => item.textContent?.startsWith(text));
    await settle(() => expect(starting("Import 3 contacts")).toBeDefined());
    await click(starting("Import 3 contacts") as HTMLElement);
    await settle(() => expect(page.textContent).toContain("3 contacts imported."));
    const working = view.fetch.getMockImplementation() as typeof fetch;
    let refused = "";
    view.fetch.mockImplementation((input, init) => {
      if (init?.method !== "DELETE" || !String(input).includes("/people/"))
        return working(input, init);
      refused ||= String(input);
      return String(input) === refused
        ? Promise.resolve(new Response(null, { status: 403 }))
        : working(input, init);
    });
    await click(button(page, "Undo import"));
    await settle(() =>
      expect(page.textContent).toContain(
        "2 contacts moved to Trash. 1 contact could not be moved yet. Try again.",
      ),
    );
    view.fetch.mockImplementation(working);
    await click(button(page, "Undo the rest"));
    await settle(() =>
      expect(page.textContent).toContain("Import undone. 3 contacts moved to Trash"),
    );
    expect(starting("Undo")).toBeUndefined();
    await view.unmount();
  });

  it("shows a recovered contact's waiting changes for review and saves only the chosen details", async () => {
    const queue = new ContactsOutbox(localStorage, contactsOutboxKey(DEMO_WEBID, DEMO_ROOT));
    const url = `${DEMO_ROOT}contacts/people/00000000-0000-4000-8000-000000000001.ttl`;
    const submitted = { name: "Ada Fern" };
    queue.queueCreate(url, { ...submitted, jobTitle: "Writer", note: "On Thursdays" }, submitted);
    const view = await setup();
    const bar = view.host.querySelector('[aria-label="Changes on this device"]');
    expect(bar?.textContent).toContain("1 change waits on this device for review.");
    expect(bar?.textContent).not.toContain("Try again");
    await click(button(view.host, "Review changes"));
    const dialog = document.querySelector('[role="alertdialog"]') as HTMLElement;
    expect(dialog.textContent).toContain("Yours: Writer");
    expect(dialog.textContent).toContain("Changed elsewhere: Astronomer");
    expect(dialog.textContent).toContain("Yours: On Thursdays");
    await click(button(dialog, "Save mine"));
    await settle(() => expect(view.host.querySelector(".con-queued")).toBeNull());
    expect(queue.list()).toEqual([]);
    const model = new ContactsModel(view.fetch, DEMO_ROOT);
    expect((await model.loadContact(url)).data).toMatchObject({
      name: "Ada Fern",
      jobTitle: "Writer",
      note: "On Thursdays",
      organization: "Fictional Observatory",
    });
  });
  it("adds a contact offline, shows it waiting on this device, and saves it on reconnect", async () => {
    // AUTHORED-BY Claude Opus 5.5
    env.width = 1280;
    const view = await setup();
    await act(async () => env.push("/contacts/import"));
    await act(async () => env.push("/contacts"));
    const workingFetch = view.fetch.getMockImplementation();
    if (!workingFetch) throw new Error("Missing pod transport");
    view.fetch.mockRejectedValue(new TypeError("Failed to fetch"));
    const onLine = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    await act(async () => env.refresh());
    const notice = view.host.querySelector('[aria-label="Offline copy"]') as HTMLElement;
    expect(notice.textContent).toContain("You can add, edit, label and delete contacts");
    await act(async () => env.push("/contacts/new"));
    const form = () => document.querySelector(".con-form") as HTMLFormElement;
    await fill(form().querySelector('[name="name"]') as HTMLInputElement, "Offline Person");
    await act(async () => {
      form().dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    await settle(() =>
      expect(view.host.querySelector(".con-queued")?.textContent).toBe(
        "1 change waits on this device and will be saved when you're back online.",
      ),
    );
    expect(view.host.querySelector(".con-detail-header")?.textContent).toContain("Offline Person");
    // The shell's sync status counts it too.
    expect(appQueueItems().map((item) => [item.label, item.where])).toEqual([
      ["Add “Offline Person”", "Contacts"],
    ]);
    view.fetch.mockImplementation(workingFetch);
    onLine.mockRestore();
    await click(button(notice, "Try again"));
    await settle(() => expect(view.host.querySelector(".con-queued")).toBeNull());
    await settle(() => expect(view.host.querySelector(".con-save")?.textContent).toBe(""));
    expect(appQueueItems()).toEqual([]);
    expect(view.host.querySelector(".con-list-heading")?.textContent).toContain("41 contacts");
    // Saved to the pod: a fresh load still shows it.
    await act(async () => env.refresh());
    expect(view.host.querySelector(".con-detail-header")?.textContent).toContain("Offline Person");
    expect(view.host.querySelector(".con-list-heading")?.textContent).toContain("41 contacts");
    await view.unmount();
  });

  it("says a queued change couldn't be saved yet while online, and discards it on request", async () => {
    // AUTHORED-BY Claude Opus 5.5
    env.width = 1280;
    const view = await setup();
    await act(async () => env.push("/contacts/import"));
    await act(async () => env.push("/contacts"));
    const workingFetch = view.fetch.getMockImplementation();
    if (!workingFetch) throw new Error("Missing pod transport");
    view.fetch.mockRejectedValue(new TypeError("Failed to fetch"));
    const onLine = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    await act(async () => env.refresh());
    await act(async () => env.push("/contacts/new"));
    const form = () => document.querySelector(".con-form") as HTMLFormElement;
    await fill(form().querySelector('[name="name"]') as HTMLInputElement, "Busy Person");
    await act(async () => {
      form().dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    const bar = () =>
      view.host.querySelector('[aria-label="Changes on this device"]') as HTMLElement;
    await settle(() => expect(bar()).not.toBeNull());
    expect(bar().textContent).not.toContain("Try again");
    // Back online, but the pod refuses writes for now. While the first write is in flight the
    // banner says the change is being saved, without offering to try again.
    let refuse: (response: Response) => void = () => {};
    const pending = new Promise<Response>((resolve) => {
      refuse = resolve;
    });
    view.fetch.mockImplementation((input, init) =>
      (init?.method ?? "GET") === "GET"
        ? workingFetch(input, init)
        : pending.then(() => new Response(null, { status: 503 })),
    );
    onLine.mockRestore();
    await click(
      button(view.host.querySelector('[aria-label="Offline copy"]') as HTMLElement, "Try again"),
    );
    await settle(() =>
      expect(view.host.querySelector(".con-queued")?.textContent).toBe(
        "1 change waits on this device and is being saved.",
      ),
    );
    expect(bar().textContent).not.toContain("Try again");
    refuse(new Response(null, { status: 503 }));
    await settle(() =>
      expect(view.host.querySelector(".con-queued")?.textContent).toBe(
        "1 change waits on this device: your contacts couldn't be saved yet.",
      ),
    );
    await settle(() => expect(view.host.querySelector(".con-save")?.textContent).toBe(""));
    await click(button(bar(), "Try again"));
    await settle(() => expect(view.host.querySelector(".con-save")?.textContent).toBe(""));
    const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false);
    await click(button(bar(), "Discard"));
    expect(confirm).toHaveBeenCalledWith(
      "Discard the change waiting on this device? It won't be saved.",
    );
    expect(bar()).not.toBeNull();
    confirm.mockReturnValueOnce(true);
    await click(button(bar(), "Discard"));
    await settle(() => expect(bar()).toBeNull());
    confirm.mockRestore();
    await view.unmount();
  });

  it("keeps the contacts with a notice, not the saved copy, for a failure while online, then the copy once offline", async () => {
    // AUTHORED-BY Claude Opus 5.5
    const view = await setup();
    await act(async () => env.push("/contacts/import"));
    await act(async () => env.push("/contacts"));
    const workingFetch = view.fetch.getMockImplementation();
    if (!workingFetch) throw new Error("Missing pod transport");
    view.fetch.mockRejectedValue(new Error("Account session is unavailable"));
    await act(async () => env.refresh());
    expect(view.host.querySelector('[aria-label="Offline copy"]')).toBeNull();
    expect(view.host.querySelector('[aria-label="Contacts not updated"]')).not.toBeNull();
    expect(findRow(view.host, "Ada Fern")).not.toBeNull();
    // A network failure the browser has not yet reported is an error too, until it does.
    view.fetch.mockRejectedValue(new TypeError("Failed to fetch"));
    await act(async () => env.refresh());
    expect(view.host.querySelector('[aria-label="Offline copy"]')).toBeNull();
    const onLine = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    try {
      await act(async () => {
        window.dispatchEvent(new Event("offline"));
      });
      await settle(() =>
        expect(view.host.querySelector('[aria-label="Offline copy"]')).not.toBeNull(),
      );
      expect(findRow(view.host, "Ada Fern")).not.toBeNull();
    } finally {
      onLine.mockRestore();
      view.fetch.mockImplementation(workingFetch);
    }
    await view.unmount();
  });

  it("keeps Contacts usable and shows a persistent recovery warning when the localStorage getter throws", async () => {
    const descriptor = Object.getOwnPropertyDescriptor(
      globalThis,
      "localStorage",
    ) as PropertyDescriptor;
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      get() {
        throw new Error("storage blocked");
      },
    });
    try {
      const view = await setup();
      expect(view.host.querySelector(".con-list-heading")?.textContent).toContain("40 contacts");
      expect(toast.error).toHaveBeenCalledWith(
        expect.stringContaining("recovery will be lost on reload"),
        { duration: Infinity },
      );
      await view.unmount();
    } finally {
      Object.defineProperty(globalThis, "localStorage", descriptor);
    }
  });
  it("virtualises a 200-contact book and reaches its last row with End", async () => {
    const view = await setup(200);
    const rows = () => view.host.querySelectorAll("[data-collection-item]");
    expect(view.host.querySelector(".con-list-heading")?.textContent).toContain("200 contacts");
    expect(rows().length).toBeLessThan(200);
    const first = findRow(view.host, "Ada Fern");
    first.focus();
    await key(first, "End");
    await settle(() => expect(document.activeElement).toBe(findRow(view.host, "Zora Example 160")));
    expect(rows().length).toBeLessThan(200);
    await view.unmount();
  });
  it.each([
    375, 768, 1280,
  ])("opens with arrow/Enter and returns focus on Escape at %spx", async (width) => {
    env.width = width;
    const view = await setup();
    const first = findRow(view.host, "Ada Fern");
    first.focus();
    await key(first, "ArrowDown");
    const next = findRow(view.host, "Amir Vale");
    expect(document.activeElement).toBe(next);
    await key(next, "Enter");
    await settle(() =>
      expect(view.host.querySelector(".con-detail-header")?.textContent).toContain("Amir Vale"),
    );
    expect(Boolean(view.host.querySelector(".ish-details"))).toBe(width >= 1024);
    // Escape closes an open menu first, and the contact only after that.
    const add = view.host.querySelector('[aria-label="Add a label to Amir Vale"]');
    const open = await menu(add);
    expect(add?.getAttribute("aria-expanded")).toBe("true");
    await key(open, "Escape");
    await settle(() => expect(document.querySelector('[role="menu"]')).toBeNull());
    expect(env.href).toContain("/contacts/c/");
    await settle(() => expect(document.activeElement).toBe(add));
    await key(document.activeElement as Element, "Escape");
    await settle(() => {
      expect(env.href).toBe("/contacts");
      expect(document.activeElement).toBe(next);
    });
    await view.unmount();
  });
  it.each([
    false,
    true,
  ])("returns to the same contact after a late virtual row, unless focus moved (%s)", async (moved) => {
    env.width = 375;
    const view = await setup();
    const amir = findRow(view.host, "Amir Vale");
    await click(amir.querySelector(".con-name") as Element);
    await settle(() => expect(view.host.querySelector(".con-detail")).not.toBeNull());
    // A narrow screen hides the virtual list until the card closes. Only its
    // first row has been laid out when the list becomes visible again.
    const parent = amir.parentElement as Element;
    const next = amir.nextSibling;
    amir.remove();
    try {
      await click(button(view.host.querySelector(".con-detail") as Element, "Back to contacts"));
      await settle(() => expect(env.href).toBe("/contacts"));
      const ada = findRow(view.host, "Ada Fern");
      await act(async () => {
        for (let frame = 0; frame < 5; frame++) {
          await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
        }
      });
      const star = ada.querySelector<HTMLButtonElement>('[aria-label="Star Ada Fern"]');
      if (moved) star?.focus();
      parent.insertBefore(amir, next);
      await settle(() => expect(document.activeElement).toBe(moved ? star : amir));
    } finally {
      if (!amir.isConnected) parent.insertBefore(amir, next);
      await view.unmount();
    }
  });
  it.each([
    375, 1280,
  ])("restores focus to the empty-state action after unstarring the only rendered contact at %spx", async (width) => {
    env.width = width;
    const view = await setup();
    await click(
      findRow(view.host, "Ada Fern").querySelector('[aria-label="Star Ada Fern"]') as Element,
    );
    await act(async () => env.push("/contacts/starred"));
    await settle(() =>
      expect(view.host.querySelectorAll("[data-collection-item]")).toHaveLength(1),
    );
    await key(findRow(view.host, "Ada Fern"), "Enter");
    await settle(() => expect(view.host.querySelector(".con-detail")).not.toBeNull());
    await click(view.host.querySelector('.con-detail [aria-label="Star Ada Fern"]') as Element);
    await click(button(view.host.querySelector(".con-detail") as Element, "Back to contacts"));
    await settle(() => {
      expect(env.href).toBe("/contacts/starred");
      expect(view.host.querySelectorAll("[data-collection-item]")).toHaveLength(0);
      expect(document.activeElement).toBe(
        // Not the + in the heading, which wide screens don't show.
        view.host.querySelector('.con-list .suite-async-state a[href="/contacts/new"]'),
      );
    });
    await view.unmount();
  });
  it.each([375, 1280])("creates and edits contacts through the form at %spx", async (width) => {
    env.width = width;
    const view = await setup();
    await act(async () => env.push("/contacts/new"));
    const form = () => document.querySelector(".con-form") as HTMLFormElement;
    const field = (name: string) =>
      form().querySelector<HTMLInputElement>(`[name="${name}"]`) as HTMLInputElement;
    await fill(field("name"), "Lane Person");
    await fill(field("emails.0.value"), "lane@example.org");
    await click(button(form(), "Add email"));
    await fill(field("emails.1.value"), "lane.work@example.org");
    await fill(field("phones.0.value"), "+1 (202) 555-0193");
    expect(field("phones.0.value").dir).toBe("ltr");
    expect(field("emails.0.value").dir).toBe("ltr");
    expect(field("name").dir).toBe("auto");
    await act(async () => {
      form().dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    await settle(() =>
      expect(view.host.querySelector(".con-detail-header")?.textContent).toContain("Lane Person"),
    );
    await settle(() => expect(view.host.querySelector(".con-save")?.textContent).toBe(""));
    expect(
      view.host.querySelector('.con-point a[href="/mail/compose?to=lane.work%40example.org"]'),
    ).not.toBeNull();
    expect(view.host.querySelector('.con-point a[href="tel:+12025550193"]')).not.toBeNull();
    expect(
      view.host.querySelector('a[href="tel:+12025550193"] .con-point-text')?.getAttribute("dir"),
    ).toBe("ltr");
    await click(view.host.querySelector('.con-detail a[href$="/edit"]') as Element);
    await fill(field("name"), "Edited Lane Person");
    await act(async () => {
      form().dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    await settle(() =>
      expect(view.host.querySelector(".con-detail-header")?.textContent).toContain(
        "Edited Lane Person",
      ),
    );
    await settle(() => expect(view.host.querySelector(".con-save")?.textContent).toBe(""));
    await view.unmount();
  });
  it("updates only locally edited fields after a refreshed remote change", async () => {
    env.width = 375;
    const view = await setup();
    await key(findRow(view.host, "Ada Fern"), "Enter");
    await settle(() => expect(view.host.querySelector(".con-detail")).not.toBeNull());
    await click(view.host.querySelector('.con-detail a[href$="/edit"]') as Element);
    const form = view.host.querySelector(".con-form") as HTMLFormElement;
    await fill(form.querySelector('[name="name"]') as HTMLInputElement, "Ada Edited");
    const model = new ContactsModel(view.fetch, DEMO_ROOT);
    const book = await model.loadAddressBook();
    const ref = env.href.split("/")[3] as string;
    const person = await model.loadContact(decodeContactRef(book.url, ref));
    await act(async () => {
      await model.updateContact(book, person, {
        ...person.data,
        organization: "Changed elsewhere",
      });
    });
    // Refresh through the real controller while the draft retains its original inputs.
    await act(async () => {
      await env.refresh();
    });
    expect((form.querySelector('[name="organization"]') as HTMLInputElement).value).toBe(
      "Fictional Observatory",
    );
    await act(async () => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    await settle(() =>
      expect(view.host.querySelector(".con-detail-header")?.textContent).toContain(
        "Changed elsewhere",
      ),
    );
    await settle(() => expect(view.host.querySelector(".con-save")?.textContent).toBe(""));
    const saved = await model.loadContact(person.url);
    expect(saved.data).toMatchObject({ name: "Ada Edited", organization: "Changed elsewhere" });
    await view.unmount();
  });
  it("announces validation and focuses the first invalid field, then confirms dirty cancellation", async () => {
    env.width = 375;
    const view = await setup();
    await act(async () => env.push("/contacts/new"));
    const form = view.host.querySelector(".con-form") as HTMLFormElement;
    await fill(form.querySelector('[name="name"]') as HTMLInputElement, "Draft");
    const email = form.querySelector('[name="emails.0.value"]') as HTMLInputElement;
    await fill(email, "broken");
    // The account comes before the emails, next to the button that fills in the rest from it.
    const account = form.querySelector('[name="webId"]') as HTMLInputElement;
    await fill(account, "http://example.org/me");
    await act(async () => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    await settle(() => {
      expect(form.querySelector(".con-form-summary")?.textContent).toBe("2 fields need attention");
      expect(document.activeElement).toBe(account);
      expect(form.querySelectorAll('[role="alert"]')).toHaveLength(2);
    });
    await fill(email, "mira.quill@example.org");
    expect(form.textContent).toContain("Mira Quill already uses this email");
    await click(button(form, "Cancel"));
    const dialog = document.querySelector('[role="alertdialog"]') as Element;
    expect(dialog.textContent).toContain("Discard changes?");
    await click(button(dialog, "Keep editing"));
    expect(env.href).toBe("/contacts/new");
    await click(button(form, "Cancel"));
    await click(
      button(document.querySelector('[role="alertdialog"]') as Element, "Discard changes"),
    );
    await settle(() => expect(env.href).toBe("/contacts"));
    await view.unmount();
  });
  it("moves a merged-away contact to Trash, and keeps its star and count until Undo", async () => {
    localStorage.clear();
    const view = await setup();
    await act(async () => env.push("/contacts/duplicates"));
    await settle(() => expect(view.host.querySelector(".con-dup-group")).not.toBeNull());
    const sage = [...view.host.querySelectorAll(".con-dup-group")].find((group) =>
      group.querySelector("h2")?.textContent?.includes("Theo Sage"),
    ) as Element;
    const [kept, copy] = [...sage.querySelectorAll<HTMLAnchorElement>("a.con-name")].map(
      (link) =>
        `${decodeContactRef(`${DEMO_ROOT}contacts/book.ttl`, link.href.split("/").at(-1) as string)}#this`,
    ) as [string, string];
    localStorage.setItem(starsKey(DEMO_WEBID), JSON.stringify([copy]));
    localStorage.setItem(
      usageKey(DEMO_WEBID),
      JSON.stringify([
        [kept, { count: 1, last: 5 }],
        [copy, { count: 3, last: 9 }],
      ]),
    );
    const starred = () => readStars(localStorage, DEMO_WEBID).has(kept);
    const count = () => readUsage(localStorage, DEMO_WEBID).get(kept)?.count;
    await click(button(sage, "Merge"));
    expect(sage.textContent).toContain("The other contacts move to Trash");
    await click(button(sage, "Merge contacts"));
    const dialog = document.querySelector('[role="alertdialog"]') as Element;
    expect(dialog.textContent).toContain("to Trash, after adding");
    await click(button(dialog, "Merge"));
    const merged = "Merged 2 contacts into Theodore Sage";
    await settle(() => expect(shownToast(merged).shown).toBe(true));
    expect([starred(), count()]).toEqual([true, 4]);
    const trash = () => view.host.querySelector('.con-sidebar a[href="/contacts/trash"]');
    expect(trash()?.textContent).toBe("Trash1");
    await shownToast(merged).undo();
    await settle(() => expect([starred(), count()]).toEqual([false, 1]));
    expect(trash()?.textContent).toBe("Trash");
    await view.unmount();
  });
  it("previews vCards, excludes the existing email, and imports only selected rows", async () => {
    const view = await setup();
    await act(async () => env.push("/contacts/import"));
    expect(button(view.host, "Contact files").getAttribute("aria-pressed")).toBe("true");
    expect(button(view.host, "From a CardDAV server").getAttribute("aria-pressed")).toBe("false");
    const picker = view.host.querySelector('[aria-label="Choose files"]') as HTMLInputElement;
    const file = new File(
      [
        "BEGIN:VCARD\r\nVERSION:4.0\r\nFN:Copy\r\nEMAIL:mira.quill@example.org\r\nEND:VCARD\r\nBEGIN:VCARD\r\nVERSION:4.0\r\nFN:Imported Person\r\nEMAIL:imported@example.org\r\nEND:VCARD\r\n",
      ],
      "contacts.vcf",
    );
    Object.defineProperty(picker, "files", { configurable: true, value: [file] });
    await act(async () => {
      picker.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await settle(() =>
      expect(view.host.querySelector(".con-wizard h2")?.textContent).toBe("Preview contacts"),
    );
    expect(
      view.host.querySelector('[aria-label="Include Copy"]')?.getAttribute("aria-checked"),
    ).toBe("false");
    expect(view.host.querySelector(".con-wizard")?.textContent).toContain(
      "Possible duplicate: Mira Quill",
    );
    const warningId = view.host
      .querySelector('[aria-label="Include Copy"]')
      ?.getAttribute("aria-describedby");
    expect(document.getElementById(warningId ?? "")?.textContent).toContain(
      "Possible duplicate: Mira Quill",
    );
    const wizard = () => view.host.querySelector(".con-wizard")?.textContent;
    expect(wizard()).toContain("1 ready, 1 to check.");
    expect(wizard()).toContain("1 person will be left out. Tick anyone you want to import.");
    // The ones to check come first, whatever their place in the file.
    expect(
      [...view.host.querySelectorAll(".con-import-table tbody th")].map((cell) => cell.textContent),
    ).toEqual(["To check (1)", "Copy", "Ready (1)", "Imported Person"]);
    await click(button(view.host, "Import 1 contact"));
    await settle(() =>
      expect(view.host.querySelector(".con-wizard")?.textContent).toContain("1 contact imported."),
    );
    expect(wizard()).toContain("1 person was left out.");
    expect(wizard()).toContain("Probably already in your contacts, or earlier in the file: Copy");
    await click(view.host.querySelector('.con-wizard a[href*="created="]') as Element);
    await settle(() => expect(findRow(view.host, "Imported Person")).not.toBeNull());
    expect(view.host.querySelectorAll("[data-collection-item]")).toHaveLength(1);
    await view.unmount();
  });
  it("imports what it can from a mixed file as one change, with the file's labels", async () => {
    const language = vi.spyOn(navigator, "language", "get").mockReturnValue("en-GB");
    const view = await setup();
    await act(async () => env.push("/contacts/import"));
    const picker = view.host.querySelector('[aria-label="Choose files"]') as HTMLInputElement;
    const card = (name: string, fields: string, version = "3.0") =>
      `BEGIN:VCARD\r\nVERSION:${version}\r\nFN:${name}\r\n${fields}\r\nEND:VCARD\r\n`;
    const file = new File(
      [
        card("Iris Import", "TEL:020 7946 0018\r\nTEL:my desk\r\nCATEGORIES:Family,Walkers") +
          card("Old Olga", "TEL;HOME:555", "1.0") +
          card("Ivo Import", "URL:https://shop.example/\r\nCATEGORIES:Walkers"),
      ],
      "phone.vcf",
    );
    Object.defineProperty(picker, "files", { configurable: true, value: [file] });
    await act(async () => {
      picker.dispatchEvent(new Event("change", { bubbles: true }));
    });
    const wizard = () => view.host.querySelector(".con-wizard") as Element;
    await settle(() => expect(wizard().querySelector("table")).not.toBeNull());
    expect(wizard().querySelector('[role="alert"]')?.textContent).toContain(
      "1 contact couldn't be read, so it isn't listed.",
    );
    const text = wizard().textContent;
    expect(text).toContain("read as United Kingdom numbers");
    expect(text).toContain("+44 20 7946 0018");
    expect(text).toContain("2 ready, 1 phone number kept in notes.");
    expect(text).toContain("Kept in the note:Phone: my desk");
    expect(text).toContain("Also add the labels in the file: Family, Walkers");
    view.fetch.mockClear();
    await click(button(wizard(), "Import 2 contacts"));
    await settle(() => expect(wizard().textContent).toContain("2 contacts imported."));
    // The people index is not read again, with everyone in it, for each contact added.
    const people = view.fetch.mock.calls.filter(
      ([input, init]) =>
        String(input).includes("/contacts/people/") && (init?.method ?? "GET") === "GET",
    );
    expect(people.length).toBeLessThan(80);
    const labels = () => view.host.querySelector('nav[aria-label="Labels"]')?.textContent;
    expect(labels()).toContain("Walkers2");
    expect(labels()).toContain("Family15");
    // The wrong file can be taken back in one go.
    await click(button(wizard(), "Undo import"));
    await settle(() =>
      expect(wizard().textContent).toContain(
        "Import undone. 2 contacts moved to Trash, where you can restore them for 30 days.",
      ),
    );
    expect(wizard().textContent).not.toContain("Undo import");
    expect(labels()).toContain("Family14");
    language.mockRestore();
    await view.unmount();
  });
  const importPage = async () => {
    const view = await setup();
    await act(async () => env.push("/contacts/import"));
    const wizard = () => view.host.querySelector(".con-wizard") as Element;
    const dropFiles = (files: File[]) =>
      act(async () => {
        const event = new Event("drop", { bubbles: true, cancelable: true });
        Object.assign(event, { dataTransfer: { types: ["Files"], files, items: [] } });
        document.body.dispatchEvent(event);
      });
    return { view, wizard, dropFiles };
  };
  it("takes files dropped anywhere on the page, and names those with no contacts", async () => {
    const { view, wizard, dropFiles } = await importPage();
    const help = wizard().querySelector("details") as Element;
    expect(help.querySelector("summary")?.textContent).toBe(
      "How to export from Google, iPhone or iCloud, Outlook, Android",
    );
    await dropFiles([new File(["%PDF"], "letter.pdf")]);
    await settle(() =>
      expect(wizard().querySelector('[role="alert"]')?.textContent).toBe(
        "No contacts were found in letter.pdf. Choose a vCard (.vcf) or CSV (.csv) file.",
      ),
    );
    await dropFiles([
      new File(["First Name,Last Name,Job Title\nCora,Table,Baker\n"], "outlook.csv"),
      new File(
        ["BEGIN:VCARD\r\nVERSION:3.0\r\nFN:Yann Less\r\nBDAY:1604-01-02\r\nEND:VCARD\r\n"],
        "phone.vcf",
      ),
      new File(["%PDF"], "letter.pdf"),
    ]);
    await settle(() => expect(wizard().querySelector("table")).not.toBeNull());
    const text = wizard().textContent;
    expect(text).toContain("No contacts were found in letter.pdf.");
    expect(text).toContain("2 ready.");
    await view.unmount();
  });
  it("lists contacts without a table on a phone, a hundred at a time", async () => {
    env.width = 390;
    const { view, wizard, dropFiles } = await importPage();
    const cards = Array.from(
      { length: 130 },
      (_, index) => `BEGIN:VCARD\r\nVERSION:3.0\r\nFN:Person ${index}\r\nEND:VCARD\r\n`,
    );
    await dropFiles([new File([cards.join("")], "many.vcf")]);
    await settle(() => expect(wizard().querySelector(".con-import-list")).not.toBeNull());
    expect(wizard().querySelector("table")).toBeNull();
    const boxes = () => wizard().querySelectorAll('.con-import-list [role="checkbox"]').length;
    expect(boxes()).toBe(100);
    await click(button(wizard(), "Show 30 more"));
    expect(boxes()).toBe(130);
    await click(wizard().querySelector('[aria-label="Include Person 129"]') as Element);
    expect(wizard().textContent).toContain("Not ticked: Person 129");
    expect(button(wizard(), "Import 129 contacts")).toBeTruthy();
    await view.unmount();
  });
  it("asks before the page closes during an import, and tells the result on another page", async () => {
    const { view, wizard, dropFiles } = await importPage();
    await dropFiles([
      new File(["BEGIN:VCARD\r\nVERSION:3.0\r\nFN:Mid Way\r\nEND:VCARD\r\n"], "one.vcf"),
    ]);
    await settle(() => expect(wizard().querySelector("table")).not.toBeNull());
    const asks = () => {
      const event = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect(asks()).toBe(false);
    await act(async () => {
      (button(wizard(), "Import 1 contact") as HTMLElement).click();
      expect(asks()).toBe(true);
      env.push("/contacts");
    });
    await settle(() => expect(vi.mocked(toast)).toHaveBeenCalledWith("1 contact imported"));
    expect(asks()).toBe(false);
    await view.unmount();
  });
  it("exports with labels, and says what the file leaves out", async () => {
    const view = await setup();
    const files: Blob[] = [];
    vi.stubGlobal(
      "URL",
      Object.assign(URL, {
        createObjectURL: (blob: Blob) => {
          files.push(blob);
          return "blob:contacts";
        },
        revokeObjectURL: () => {},
      }),
    );
    await click(button(view.host, "Export all (.vcf)"));
    expect(vi.mocked(toast).mock.lastCall).toEqual([
      "Exported 40 contacts",
      { description: expect.stringContaining("Labels are included.") },
    ]);
    expect(await files[0]?.text()).toMatch(/CATEGORIES:.*Family/);
    await view.unmount();
  });
  it("filters labels and highlights search while keeping search inside the current label", async () => {
    const view = await setup();
    const family = [...view.host.querySelectorAll<HTMLAnchorElement>(".con-sidebar a")].find((a) =>
      a.textContent?.includes("Family"),
    );
    await click(family as Element);
    await settle(() =>
      expect(view.host.querySelector(".con-list-heading")?.textContent).toContain("14 contacts"),
    );
    await act(async () => env.push(`${env.href}?q=Mira`));
    await settle(() => {
      expect(view.host.querySelectorAll("[data-collection-item]")).toHaveLength(1);
      expect(view.host.querySelector("mark")?.textContent).toBe("Mira");
    });
    await act(async () => env.push(`${env.href.split("?")[0]}?q=no-such-person-987`));
    await settle(() => expect(view.host.textContent).toContain("No matches"));
    await view.unmount();
  });
  it.each([
    ["ada", ""],
    ["", "ada"],
  ])("writes a search changed back to '%s' before the router renders", async (initial, other) => {
    // The standalone frame normally uses a submit-only search box. Use the app's
    // own search here so every keystroke reaches the list, as in the signed-in shell.
    const frame = await import("@/components/interim-shell/suite-frame");
    const { AppSearch } = await import("../src/shell/search/app-search");
    const Frame = frame.SuiteFrame;
    const rendered = vi
      .spyOn(frame, "SuiteFrame")
      .mockImplementation(({ search, ...props }) =>
        createElement(
          Frame,
          props,
          search && createElement(AppSearch, { app: props.app, search }),
          props.children,
        ),
      );
    const view = await setup();
    const previous = window.location.href;
    try {
      const start = initial ? `/contacts?q=${initial}` : "/contacts";
      await act(async () => env.push(start));
      // History updates synchronously. Hold the route snapshot at the earlier render.
      vi.mocked(window.history.pushState).mockRestore();
      vi.mocked(window.history.replaceState).mockRestore();
      window.history.replaceState(null, "", start);
      const box = view.host.querySelector<HTMLInputElement>(
        "[data-global-search]",
      ) as HTMLInputElement;
      expect(box.value).toBe(initial);
      for (const text of [other, initial]) {
        await fill(box, text);
        expect(box.value).toBe(text);
        await click(document.body);
        expect(
          new URLSearchParams(window.location.search).get("q"),
          `writing ${text} from ${initial}`,
        ).toBe(text || null);
        expect(box.value).toBe(text);
      }
    } finally {
      rendered.mockRestore();
      window.history.replaceState(null, "", previous);
      await view.unmount();
    }
  });
  it("lists the best match first, without letters, and opens it with Enter", async () => {
    // Used to sort the matches A to Z again, so a name one letter away came first.
    const view = await setup();
    const box = view.host.querySelector<HTMLInputElement>("[data-global-search]");
    const submit = () =>
      act(async () => {
        box?.form?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      });
    await fill(box as HTMLInputElement, "vale");
    await submit();
    expect(env.href).toBe("/contacts?q=vale");
    const rows = () =>
      [...view.host.querySelectorAll("[data-collection-item]")].map((row) =>
        row.getAttribute("aria-label"),
      );
    await settle(() => expect(rows()[0]).toBe("Amir Vale"));
    expect(view.host.querySelector(".con-section-letter")?.textContent).toBe("");
    expect(view.host.querySelector(".con-list-heading")?.textContent).not.toContain("Jump");
    await submit();
    expect(env.href).toMatch(/^\/contacts\/c\/[^/]+\?q=vale$/);
    await settle(() =>
      expect(view.host.querySelector(".con-detail-header")?.textContent).toContain("Amir Vale"),
    );
    await view.unmount();
  });
  it("says why someone is listed when it isn't for their name", async () => {
    const view = await setup();
    await act(async () => env.push("/contacts?q=family"));
    await settle(() =>
      expect(view.host.querySelector(".con-match")?.textContent).toBe("Label: Family"),
    );
    expect(view.host.querySelector(".con-match mark")?.textContent).toBe("Family");
    await act(async () => env.push("/contacts?q=555"));
    await settle(() =>
      expect(view.host.querySelector('.con-match bdi[dir="ltr"] mark')?.textContent).toBe("555"),
    );
    await act(async () => env.push("/contacts?q=amir"));
    await settle(() => expect(view.host.querySelector(".con-name mark")).not.toBeNull());
    expect(findRow(view.host, "Amir Vale").querySelector(".con-match")).toBeNull();
    await view.unmount();
  });
  it.each([
    "unknown",
    "Z3JvdXBzL3JlbW92ZWQudHRs",
  ])("shows an unknown label (%s) with a link back to All contacts", async (ref) => {
    const view = await setup();
    await act(async () => env.push(`/contacts/label/${ref}`));
    await settle(() => expect(view.host.querySelector("h1")?.textContent).toBe("Label not found"));
    expect(view.host.textContent).not.toContain("No matches");
    const back = view.host.querySelector<HTMLAnchorElement>('.con-list a[href="/contacts"]');
    expect(back?.textContent).toBe("All contacts");
    await click(back as Element);
    await settle(() => expect(view.host.querySelector("h1")?.textContent).toBe("All contacts"));
    await view.unmount();
  });
  it("stars, deletes and restores a contact with its labels through the real model", async () => {
    const view = await setup();
    const first = findRow(view.host, "Ada Fern");
    await click(first.querySelector('[aria-label="Star Ada Fern"]') as Element);
    expect(first.querySelector('[aria-label="Star Ada Fern"]')?.getAttribute("aria-pressed")).toBe(
      "true",
    );
    first.focus();
    await key(first, "Enter");
    await settle(() =>
      expect(view.host.querySelector(".con-detail-header")?.textContent).toContain("Ada Fern"),
    );
    const detail = view.host.querySelector(".con-detail") as HTMLElement;
    expect(
      detail.querySelector('a[href="/mail/compose?to=ada.fern%40example.org"]'),
    ).not.toBeNull();
    // Opening a card must not send the person's address anywhere: Next would prefetch the links.
    const outside = [...detail.querySelectorAll('a[href^="/mail"], a[href^="/chat"]')];
    expect(outside.length).toBeGreaterThan(0);
    expect(outside.filter((a) => a.getAttribute("data-prefetch") !== "off")).toEqual([]);
    await menu(detail.querySelector('[aria-label="More for Ada Fern"]'));
    await click(menuItem("Delete"));
    // It goes to Trash and can be undone, so nothing is asked.
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
    await settle(() =>
      expect(view.host.querySelector(".con-list-heading")?.textContent).toContain("39 contacts"),
    );
    await settle(() => expect(toast).toHaveBeenCalledWith("Deleted 'Ada Fern'", expect.anything()));
    await shownToast("Deleted 'Ada Fern'").undo();
    await settle(() => expect(findRow(view.host, "Ada Fern").textContent).toContain("Family"));
    await view.unmount();
  });
  it("moves this device's stars to the address book, and shows them as before", async () => {
    const file = (await buildDemoSeed(1000)).find(
      ({ path, body }) => path.startsWith("contacts/people/") && String(body).includes("Ada Fern"),
    );
    const ada = `${DEMO_ROOT}${file?.path}#this`;
    const elsewhere = "https://other.example/people/x.ttl#this";
    localStorage.setItem(starsKey(DEMO_WEBID), JSON.stringify([ada, elsewhere]));
    const view = await setup();
    // One that isn't in this address book stays where it was.
    await settle(() => expect([...readStars(localStorage, DEMO_WEBID)]).toEqual([elsewhere]));
    const star = findRow(view.host, "Ada Fern").querySelector('[aria-label="Star Ada Fern"]');
    expect(star?.getAttribute("aria-pressed")).toBe("true");
    expect(
      view.host.querySelector('.con-sidebar [aria-label="Labels"]')?.textContent,
    ).not.toContain("Starred");
    await click(star as Element);
    expect(star?.getAttribute("aria-pressed")).toBe("false");
    await view.unmount();
  });
  it("offers a choice of private address books when another app has made one", async () => {
    const view = await setup();
    const selector = '.con-sidebar select[aria-label="Address book"]';
    expect(view.host.querySelector(selector)).toBeNull();
    const book = `${DEMO_ROOT}Music/index.ttl`;
    const model = new ContactsModel(view.fetch, DEMO_ROOT);
    await act(async () => {
      await model.transport.commit([
        { url: book, dataset: buildAddressBook(book, { title: "Music" }), etag: null },
        { url: new URL("people.ttl", book).href, dataset: new Store(), etag: null },
        { url: new URL("groups.ttl", book).href, dataset: new Store(), etag: null },
      ]);
      await registerAddressBook(
        model,
        `${DEMO_ROOT}settings/privateTypeIndex.ttl`,
        undefined,
        book,
      );
      await env.refresh();
    });
    expect(
      (await discoverContacts(model, `${DEMO_ROOT}settings/privateTypeIndex.ttl`)).books,
    ).toContain(`${book}#this`);
    await settle(() => expect(view.host.querySelector(selector)?.textContent).toContain("Music"));
    const select = view.host.querySelector<HTMLSelectElement>(selector);
    if (!select) throw new Error("Missing book choice");
    await act(async () => {
      select.value = book;
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await settle(() => expect(view.host.textContent).toContain("No contacts yet"));
    expect(view.host.querySelector<HTMLSelectElement>(selector)?.value).toBe(book);
    await view.unmount();
  });
  it("dismisses the message about contacts saved elsewhere without moving any contacts", async () => {
    const view = await setup();
    const banner = view.host.querySelector(".con-migration") as HTMLElement;
    expect(banner.getAttribute("aria-label")).toBe("Contacts saved by another app");
    expect(banner.textContent).toContain("Another app saved 2 contacts outside your address book");
    await click(banner.querySelector('[aria-label="Dismiss this message"]') as Element);
    expect(view.host.querySelector(".con-migration")).toBeNull();
    expect(view.host.querySelector(".con-list-heading")?.textContent).toContain("40 contacts");
    await view.unmount();
  });
  it("reports both verified moves when the reply to deleting an original is lost", async () => {
    const view = await setup();
    const fetch = view.fetch.getMockImplementation() as typeof globalThis.fetch;
    let deleted = "";
    view.fetch.mockImplementation(async (input, init) => {
      const response = await fetch(input, init);
      if (!deleted && init?.method === "DELETE" && response.ok) {
        deleted = String(input);
        throw new TypeError("Failed to fetch");
      }
      return response;
    });
    await click(button(view.host.querySelector(".con-migration") as Element, "Move them here"));
    await settle(() =>
      expect(vi.mocked(toast).mock.calls.some(([text]) => String(text).includes("moved"))).toBe(
        true,
      ),
    );
    expect(deleted).not.toBe("");
    expect((await fetch(deleted)).status).toBe(404);
    expect(view.host.querySelector(".con-migration")).toBeNull();
    expect(view.host.querySelector(".con-list-heading")?.textContent).toContain("42 contacts");
    expect(shownToast("2 contacts moved into your address book.").shown).toBe(true);
    expect(toast.error).not.toHaveBeenCalled();
    await view.unmount();
  });
  it("keeps the result of a move out of the next account", async () => {
    const view = await setup();
    const fetch = view.fetch.getMockImplementation() as typeof globalThis.fetch;
    let active = true;
    Object.assign((env.state as { session: object }).session, { active: () => active });
    view.fetch.mockImplementation(async (input, init) => {
      if (init?.method === "DELETE") {
        active = false;
        return new Response(null, { status: 403 });
      }
      return fetch(input, init);
    });
    const move = button(view.host.querySelector(".con-migration") as Element, "Move them here");
    await click(move);
    await settle(() => {
      expect(active).toBe(false);
      expect(move.disabled).toBe(false);
    });
    expect(toast.error).not.toHaveBeenCalled();
    expect(vi.mocked(toast).mock.calls.flat().join(" ")).not.toContain("moved");
    // The first person comes back and finishes it, so nothing is left for the next test.
    active = true;
    view.fetch.mockImplementation(fetch);
    await click(
      button(view.host.querySelector('[aria-label="Unfinished changes"]') as Element, "Try again"),
    );
    await settle(() => expect(view.host.querySelector(".con-migration")).toBeNull());
    await view.unmount();
  });
  it("makes no promise about originals when a move cannot be confirmed", async () => {
    const view = await setup();
    const fetch = view.fetch.getMockImplementation() as typeof globalThis.fetch;
    let blocked = "";
    view.fetch.mockImplementation(async (input, init) => {
      if (init?.method === "DELETE") {
        blocked ||= String(input);
        if (String(input) === blocked) return new Response(null, { status: 503 });
      }
      return fetch(input, init);
    });
    await click(button(view.host.querySelector(".con-migration") as Element, "Move them here"));
    await settle(() =>
      expect(vi.mocked(toast).mock.calls.some(([text]) => String(text).includes("moved"))).toBe(
        true,
      ),
    );
    expect(toast).toHaveBeenCalledWith(
      "1 moved. We couldn't confirm 1 move. Check your address book before trying again.",
    );
    expect(vi.mocked(toast).mock.calls.flat().join(" ")).not.toContain("originals are safe");
    expect((await fetch(blocked)).status).toBe(200);
    // A fresh load can finish the pending move without making another copy.
    view.fetch.mockImplementation(fetch);
    await click(
      button(view.host.querySelector('[aria-label="Unfinished changes"]') as Element, "Try again"),
    );
    await settle(() => {
      expect(view.host.querySelector(".con-migration")).toBeNull();
      expect(view.host.querySelector(".con-list-heading")?.textContent).toContain("42 contacts");
    });
    expect((await fetch(blocked)).status).toBe(404);
    await view.unmount();
  });
  it("migrates the PM banner candidates sequentially and never fetches external WebIDs", async () => {
    const view = await setup();
    await click(button(view.host.querySelector(".con-migration") as Element, "Move them here"));
    await settle(() => {
      expect(view.host.querySelector(".con-migration")).toBeNull();
      expect(view.host.querySelector(".con-list-heading")?.textContent).toContain("42 contacts");
    });
    const bob = findRow(view.host, "Bob Meadow");
    bob.focus();
    await key(bob, "Enter");
    await settle(() =>
      expect(
        view.host.querySelector('.con-detail a[href="https://bob.demo.pod/profile/card#me"]'),
      ).not.toBeNull(),
    );
    expect(view.fetch.mock.calls.some((call) => String(call[0]).includes("bob.demo.pod"))).toBe(
      false,
    );
    await view.unmount();
  });
  // AUTHORED-BY Claude Opus 5.5
  it("lists contacts reached from their card under Frequently contacted, most used first", async () => {
    const view = await setup();
    const restoreFrames = withFrames();
    // Contact links would navigate away; the test only needs their click handlers.
    const stay = (event: Event) => event.preventDefault();
    document.addEventListener("click", stay);
    try {
      await act(async () => env.push("/contacts/frequent"));
      await settle(() =>
        expect(view.host.querySelector(".con-list h2")?.textContent).toBe(
          "No frequent contacts yet",
        ),
      );
      expect(view.host.textContent).toContain(
        "When you email, message or call someone from their contact, they appear here",
      );
      expect(view.host.querySelector('.con-list a[href="/contacts/import"]')).toBeNull();
      await act(async () => env.push("/contacts"));
      await settle(() => expect(findRow(view.host, "Ada Fern")).not.toBeNull());
      for (const name of ["Ada Fern", "Bob Meadow"]) {
        const row = findRow(view.host, name);
        row.focus();
        await key(row, "Enter");
        await settle(() =>
          expect(view.host.querySelector(".con-detail-header")?.textContent).toContain(name),
        );
        const detail = view.host.querySelector(".con-detail") as HTMLElement;
        const actions = [...detail.querySelectorAll<HTMLAnchorElement>(".con-quick a")];
        // Message needs an account, which only Bob has.
        const wanted = name === "Bob Meadow" ? ["Email", "Message"] : ["Email"];
        for (const action of wanted)
          await click(actions.find((link) => link.textContent === action) as Element);
        expect(env.left.splice(0)).toEqual(
          name === "Bob Meadow"
            ? [
                "/mail/compose?to=bob.meadow%40example.org",
                "/chat/new?with=https%3A%2F%2Fbob.demo.pod%2Fprofile%2Fcard%23me",
              ]
            : ["/mail/compose?to=ada.fern%40example.org"],
        );
        await click(button(detail, "Back to contacts"));
      }
      const nav = view.host.querySelector('a[href="/contacts/frequent"]') as HTMLElement;
      expect(nav.textContent).toBe("Frequently contacted2");
      await click(nav);
      await settle(() =>
        expect(view.host.querySelector("#con-list-title")?.textContent).toBe(
          "Frequently contacted",
        ),
      );
      const rows = [...view.host.querySelectorAll("[data-collection-item]")].map((row) =>
        row.getAttribute("aria-label"),
      );
      expect(rows).toEqual(["Bob Meadow", "Ada Fern"]);
      // Search keeps the most-used-first order.
      await act(async () => env.push("/contacts/frequent?q=ada"));
      await settle(() =>
        expect(
          [...view.host.querySelectorAll("[data-collection-item]")].map((row) =>
            row.getAttribute("aria-label"),
          ),
        ).toEqual(["Ada Fern"]),
      );
      const stored = JSON.parse(
        localStorage.getItem(`solid-suite:contacts:usage:${DEMO_WEBID}`) ?? "[]",
      );
      expect(stored.map((entry: [string, { count: number }]) => entry[1].count)).toEqual([2, 1]);
    } finally {
      document.removeEventListener("click", stay);
      await view.unmount();
      restoreFrames();
    }
  });

  it("still opens contact links when this browser cannot store usage counts", async () => {
    const view = await setup();
    const stay = (event: Event) => event.preventDefault();
    document.addEventListener("click", stay);
    const save = localStorage.setItem.bind(localStorage);
    // A Storage instance turns assigned properties into items: spy on its prototype.
    const setItem = vi
      .spyOn(Object.getPrototypeOf(localStorage) as Storage, "setItem")
      .mockImplementation((key, value) => {
        if (key.includes(":usage:")) throw new Error("quota");
        save(key, value);
      });
    try {
      const row = findRow(view.host, "Ada Fern");
      row.focus();
      await key(row, "Enter");
      await settle(() => expect(view.host.querySelector(".con-detail-header")).not.toBeNull());
      await click(
        view.host.querySelector(
          '.con-point a[href="/mail/compose?to=ada.fern%40example.org"]',
        ) as Element,
      );
      expect(toast.error).not.toHaveBeenCalled();
      const nav = view.host.querySelector('a[href="/contacts/frequent"]') as HTMLElement;
      expect(nav.textContent).toBe("Frequently contacted");
    } finally {
      setItem.mockRestore();
      document.removeEventListener("click", stay);
      await view.unmount();
    }
  });

  it("looks up another site's public profile only on request, without credentials", async () => {
    // The demo answers for its own fictional people, so Bob's profile is moved to the web.
    const view = await setup(40, (files) =>
      files.map((file) =>
        file.path.startsWith("contacts/") && typeof file.body === "string"
          ? { ...file, body: file.body.replaceAll("bob.demo.pod", "bob.example") }
          : file,
      ),
    );
    await click(button(view.host.querySelector(".con-migration") as Element, "Move them here"));
    await settle(() => expect(view.host.querySelector(".con-migration")).toBeNull());
    const remote = vi.fn(
      async (_input: RequestInfo | URL, _init?: RequestInit) =>
        new Response(
          `@prefix v: <http://www.w3.org/2006/vcard/ns#>.
           <https://bob.example/profile/card#me> <http://xmlns.com/foaf/0.1/name> "Bob M.";
             v:organization-name "Meadow Works"; v:role <https://example.org/not-text>;
             v:hasEmail [ v:value <mailto:bob@meadow.example> ]; v:hasTelephone [ v:value "+1 555" ].`,
          { headers: { "content-type": "text/turtle" } },
        ),
    );
    const pageFetch = globalThis.fetch;
    globalThis.fetch = remote as typeof fetch;
    try {
      const bob = findRow(view.host, "Bob Meadow");
      bob.focus();
      await key(bob, "Enter");
      const profile = () => view.host.querySelector(".con-profile") as HTMLElement;
      await settle(() => expect(profile()).not.toBeNull());
      expect(remote).not.toHaveBeenCalled();
      expect(profile().textContent).toContain("Asks bob.example for their role, email and phone.");
      await click(button(profile(), "Show profile details"));
      await settle(() =>
        expect(profile().querySelector("a")?.textContent).toBe("Bob M.bob.example"),
      );
      expect(profile().querySelector("button")).toBeNull();
      const card = profile().querySelector('[aria-label="Public profile of Bob Meadow"]');
      expect(card?.textContent).toContain("Meadow Works");
      expect(card?.textContent).toContain("bob@meadow.example");
      // A role given as a link and a phone without tel: are left out.
      expect(card?.textContent).not.toContain("Role");
      expect(card?.textContent).not.toContain("555");
      expect(String(remote.mock.calls[0]?.[0])).toBe("https://bob.example/profile/card");
      expect(remote.mock.calls[0]?.[1]?.credentials).toBe("omit");
      expect(view.fetch.mock.calls.some((call) => String(call[0]).includes("bob.example"))).toBe(
        false,
      );
      // A profile without a name says so and can be asked again.
      remote.mockResolvedValue(
        new Response(
          "<https://bob.example/profile/card#me> a <http://xmlns.com/foaf/0.1/Person> .",
          {
            headers: { "content-type": "text/turtle" },
          },
        ),
      );
      await click(button(view.host.querySelector(".con-detail") as Element, "Back to contacts"));
      const again = findRow(view.host, "Bob Meadow");
      again.focus();
      await key(again, "Enter");
      await settle(() => expect(profile()?.querySelector("button")).not.toBeNull());
      await click(button(profile(), "Show profile details"));
      await settle(() =>
        expect(profile().textContent).toContain("No public details found at bob.example."),
      );
      expect(profile().querySelector("a")?.textContent).toBe("Public profilebob.example");
    } finally {
      globalThis.fetch = pageFetch;
      await view.unmount();
    }
  });
  it("reads a profile in the user's own storage automatically and shows its public details", async () => {
    const view = await setup(40, (files) =>
      files.map((file) =>
        file.path.startsWith("contacts/") && typeof file.body === "string"
          ? {
              ...file,
              body: file.body.replaceAll("https://bob.demo.pod/profile/card#me", DEMO_WEBID),
            }
          : file,
      ),
    );
    const bob = findRow(view.host, "Bob Meadow");
    bob.focus();
    await key(bob, "Enter");
    const profile = () => view.host.querySelector(".con-profile") as HTMLElement;
    await settle(() =>
      expect(profile()?.querySelector("a")?.textContent).toBe("Alice Wilderalice.demo.pod"),
    );
    expect(profile().querySelector("button")).toBeNull();
    expect(profile().querySelector(".suite-typed-view")).not.toBeNull();
    await view.unmount();
  });
  it("keeps usage counts another tab saved meanwhile", async () => {
    const view = await setup();
    const stay = (event: Event) => event.preventDefault();
    document.addEventListener("click", stay);
    const storeKey = `solid-suite:contacts:usage:${DEMO_WEBID}`;
    try {
      const row = findRow(view.host, "Ada Fern");
      row.focus();
      await key(row, "Enter");
      await settle(() => expect(view.host.querySelector(".con-detail-header")).not.toBeNull());
      const mail = () =>
        view.host.querySelector(
          '.con-point a[href="/mail/compose?to=ada.fern%40example.org"]',
        ) as Element;
      await click(mail());
      // Another tab records Bob without this tab seeing a storage event.
      const stored = JSON.parse(localStorage.getItem(storeKey) ?? "[]");
      localStorage.setItem(
        storeKey,
        JSON.stringify([...stored, ["https://elsewhere.example/bob#this", { count: 5, last: 1 }]]),
      );
      await click(mail());
      expect(new Map(JSON.parse(localStorage.getItem(storeKey) ?? "[]"))).toEqual(
        new Map([
          ["https://elsewhere.example/bob#this", { count: 5, last: 1 }],
          [expect.stringContaining("#this"), { count: 2, last: expect.any(Number) }],
        ]),
      );
    } finally {
      document.removeEventListener("click", stay);
      await view.unmount();
    }
  });

  // AUTHORED-BY Claude Opus 5.6
  it("shows labels as chips, removes one, and adds an existing or a new one", async () => {
    const view = await setup();
    const row = findRow(view.host, "Ada Fern");
    row.focus();
    await key(row, "Enter");
    const chips = () =>
      [...view.host.querySelectorAll(".con-label-chip")].map((chip) => chip.textContent);
    await settle(() => expect(chips()).toContain("Family"));
    const others = chips().filter((name) => name !== "Family");
    await click(view.host.querySelector('[aria-label="Remove label Family"]') as Element);
    expect(chips()).toEqual(others);
    expect(document.activeElement?.closest(".con-labels")).not.toBeNull();
    await menu(view.host.querySelector('[aria-label="Add a label to Ada Fern"]'));
    await click(menuItem("Family"));
    expect(chips()).toContain("Family");
    await click(menuItem("New label…"));
    const field = await vi.waitFor(() => {
      const input = view.host.querySelector<HTMLInputElement>(".con-label-new input");
      if (!input) throw new Error("No name field");
      return input;
    });
    // The name of a label that exists adds that one; there is never a second copy.
    await fill(field, "Walkers");
    await act(async () => {
      field.form?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    await settle(() => expect(chips()).toContain("Walkers"));
    expect(view.host.querySelector('nav[aria-label="Labels"]')?.textContent).toContain("Walkers1");
    await view.unmount();
  });
  it("selects several contacts, then labels, deletes and restores them together", async () => {
    const view = await setup();
    const select = (name: string) =>
      click(findRow(view.host, name).querySelector('[aria-label^="Select "]') as Element);
    const bar = () => view.host.querySelector('[aria-label="Selected contacts"]') as Element;
    expect(bar()).toBeNull();
    await select("Ada Fern");
    await select("Amir Vale");
    expect(env.href).toBe("/contacts");
    expect(bar().textContent).toContain("2 selected");
    await menu(button(bar(), "Label"));
    await click(menuItem("Book club"));
    await settle(() => expect(toast).toHaveBeenCalled());
    const said = vi.mocked(toast).mock.lastCall?.[0] as string;
    expect(said).toMatch(/^Added Book club to [12] contacts?$/);
    await settle(() => expect(findRow(view.host, "Amir Vale").textContent).toContain("Book club"));
    await click(button(bar(), "Delete"));
    await click(
      button(document.querySelector('[role="alertdialog"]') as Element, "Delete 2 contacts"),
    );
    expect(bar()).toBeNull();
    // The button that asked has gone with the bar, so the keyboard goes on from the list.
    await settle(() =>
      expect(document.activeElement).toBe(view.host.querySelector("#con-list-title")),
    );
    await settle(() => expect(shownToast("2 contacts moved to Trash").shown).toBe(true));
    expect(view.host.querySelector(".con-list-heading")?.textContent).toContain("38 contacts");
    // One toast for both, not one each.
    expect(shownToast("Deleted 'Ada Fern'").shown).toBe(false);
    await shownToast("2 contacts moved to Trash").undo();
    await settle(() =>
      expect(view.host.querySelector(".con-list-heading")?.textContent).toContain("40 contacts"),
    );
    expect(findRow(view.host, "Ada Fern").textContent).toContain("Family");
    // Leaving the view leaves nothing selected behind.
    await select("Ada Fern");
    await click(button(bar(), "Select all 40"));
    expect(bar().textContent).toContain("40 selected");
    await act(async () => env.push("/contacts/starred"));
    await settle(() => expect(bar()).toBeNull());
    await view.unmount();
  });
  it("emails or merges the selected contacts, and undoes the merge", async () => {
    const view = await setup();
    const select = (name: string) =>
      click(findRow(view.host, name).querySelector('[aria-label^="Select "]') as Element);
    const bar = () => view.host.querySelector('[aria-label="Selected contacts"]') as Element;
    await select("Ada Fern");
    expect((button(bar(), "Merge") as HTMLButtonElement).disabled).toBe(true);
    await select("Amir Vale");
    const email = [...bar().querySelectorAll("a")].find((link) => link.textContent === "Email");
    expect(decodeURIComponent(email?.getAttribute("href") ?? "")).toMatch(
      /^\/mail\/compose\?to=[^,]+@[^,]+,[^,]+@[^,]+$/,
    );
    await click(button(bar(), "Merge"));
    const review = document.querySelector(".con-merge-dialog") as Element;
    expect(review.textContent).toContain("Merge 2 contacts");
    await click(button(review, "Merge contacts"));
    await click(button(document.querySelector('[role="alertdialog"]') as Element, "Merge"));
    const merged = "Merged 2 contacts into Ada Fern";
    await settle(() =>
      expect(document.activeElement).toBe(view.host.querySelector("#con-list-title")),
    );
    await settle(() => expect(shownToast(merged).shown).toBe(true));
    expect(document.querySelector(".con-merge-dialog")).toBeNull();
    expect(bar()).toBeNull();
    const count = () => view.host.querySelector(".con-list-heading")?.textContent;
    expect(count()).toContain("39 contacts");
    await shownToast(merged).undo();
    await settle(() => expect(count()).toContain("40 contacts"));
    await view.unmount();
  });
  it("starts a chat with the selected contacts who have a Solid account", async () => {
    // Which contacts have one is read from the address book.
    const view = await setup();
    const row = (name: string) => findRow(view.host, name);
    const names = [...view.host.querySelectorAll("[data-collection-item]")].map(
      (item) => item.getAttribute("aria-label") as string,
    );
    const model = new ContactsModel(view.fetch, DEMO_ROOT);
    const people = await model.loadPeople(await model.loadAddressBook());
    const loaded = await Promise.all(people.data.map(({ id }) => model.loadContact(id)));
    const has = (name: string) => loaded.find(({ data }) => data.name === name)?.data.webId;
    const account = names.find((name) => has(name)) as string;
    const without = names.find((name) => !has(name)) as string;
    const select = (name: string) =>
      click(row(name).querySelector('[aria-label^="Select "]') as Element);
    const bar = () => view.host.querySelector('[aria-label="Selected contacts"]') as Element;
    await select(without);
    expect((button(bar(), "Message") as HTMLButtonElement).disabled).toBe(true);
    expect(bar().textContent).toContain("No Solid accounts");
    await select(account);
    // One person to write to: their own conversation, not a group.
    const link = [...bar().querySelectorAll("a")].find((a) => a.textContent === "Message");
    expect(link?.getAttribute("href")).toBe(
      `/chat/new?with=${encodeURIComponent(has(account) as string)}`,
    );
    expect(bar().textContent).toContain("1 without a Solid account");
  });
  it("emails everyone with a label", async () => {
    const view = await setup();
    await menu(view.host.querySelector('[aria-label="Manage Book club"]') as Element);
    const item = menuItem("Email everyone");
    expect(item.getAttribute("href")).toContain("/mail/compose?to=");
    await view.unmount();
  });
  it("selects by tapping on a phone, only after Select", async () => {
    env.width = 375;
    const view = await setup();
    const checkGrid = (selecting: boolean) => {
      const row = findRow(view.host, "Ada Fern");
      const count = selecting ? 3 : 2;
      expect(row.closest('[role="grid"]')?.getAttribute("aria-colcount")).toBe(String(count));
      expect(row.querySelectorAll("td")).toHaveLength(count);
      expect(row.querySelectorAll('[aria-label="Select Ada Fern"]')).toHaveLength(
        selecting ? 1 : 0,
      );
      expect(row.querySelector("td:nth-last-child(2) .con-name")?.textContent).toBe("Ada Fern");
      expect(row.querySelector("td:last-child .con-star")).not.toBeNull();
    };
    checkGrid(false);
    await click(button(view.host.querySelector(".con-list") as Element, "Select"));
    checkGrid(true);
    const cell = () => findRow(view.host, "Ada Fern").querySelector(".con-name") as Element;
    await click(cell());
    expect(env.href).toBe("/contacts");
    expect(view.host.querySelector(".con-selection")?.textContent).toContain("1 selected");
    await click(view.host.querySelector('[aria-label="Clear selection"]') as Element);
    expect(view.host.querySelector(".con-selection")).toBeNull();
    checkGrid(false);
    await click(cell());
    await settle(() => expect(env.href).toContain("/contacts/c/"));
    await view.unmount();
  });
  it.each([
    [569, []],
    [570, ["Email", "Labels"]],
    [659, ["Email", "Labels"]],
    [660, ["Email", "Phone", "Labels"]],
    [809, ["Email", "Phone", "Labels"]],
    [810, ["Email", "Phone", "Job title and organisation", "Labels"]],
  ] as const)("counts only the columns that fit a %ipx list on desktop", async (width, details) => {
    const size = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(width);
    const view = await setup();
    try {
      const row = findRow(view.host, "Ada Fern");
      const table = row.closest('[role="grid"]') as HTMLElement;
      const expected = ["Name", ...details, "Star"];
      expect(table.getAttribute("aria-colcount")).toBe(String(expected.length + 1));
      expect([...table.querySelectorAll("th")].slice(1).map((cell) => cell.textContent)).toEqual(
        expected,
      );
      expect(row.querySelectorAll("td")).toHaveLength(expected.length + 1);
      expect(row.querySelector('td:first-child [aria-label="Select Ada Fern"]')).not.toBeNull();
      expect(row.querySelector("td:last-child .con-star")).not.toBeNull();
    } finally {
      size.mockRestore();
      await view.unmount();
    }
  });
  it("jumps to a letter's first contact", async () => {
    const view = await setup();
    const restoreFrames = withFrames();
    try {
      await click(view.host.querySelector('[aria-label="A–Z: jump to a letter"]') as Element);
      const letters = document.querySelector(".con-letters") as Element;
      await click(button(letters, "M"));
      await settle(() => expect(document.querySelector(".con-letters")).toBeNull());
      expect(
        (view.host.querySelector(".suite-table-viewport") as HTMLElement).scrollTop,
      ).toBeGreaterThan(0);
    } finally {
      await view.unmount();
      restoreFrames();
    }
  });
  it.each([
    [403, "You don't have access to some mail."],
    [503, "We couldn't check all your mail."],
  ] as const)("offers a search even when Mail returns %i and no match was found", async (status, warning) => {
    const view = await setup();
    const accounts = vi.spyOn(MailClient.prototype, "accounts").mockRejectedValue({ status });
    try {
      await key(findRow(view.host, "Ada Fern"), "Enter");
      await settle(() => {
        const recent = view.host.querySelector(".con-recent");
        expect(recent?.querySelector('[role="status"]')?.textContent).toBe(warning);
        expect(recent?.querySelector("ul")?.hidden).toBe(true);
        const search = recent?.querySelector("a");
        expect(search?.textContent).toBe("Search Mail for Ada Fern");
        expect(search?.dataset.prefetch).toBe("off");
        const href = new URL(search?.href as string);
        expect(href.pathname).toBe("/mail/search");
        expect(href.searchParams.get("q")).toBe(
          'from:"ada.fern@example.org" OR to:"ada.fern@example.org"',
        );
      });
    } finally {
      accounts.mockRestore();
      await view.unmount();
    }
  });
  it("shows recent mail with a person after the card, and nothing for someone without any", async () => {
    const view = await setup();
    const client = new MailClient(view.fetch, DEMO_ROOT, DEMO_WEBID, "demo");
    await client.importMailbox(
      "home",
      (async function* () {
        yield new TextEncoder().encode(
          [
            "From - Thu Jan  1 10:00:00 2026",
            "Message-ID: <a@example.org>",
            "Date: Thu, 01 Jan 2026 10:00:00 +0000",
            "From: Ada <ada.fern@example.org>",
            "To: alice@example.org",
            "Subject: Star party",
            "X-Gmail-Labels: Inbox",
            "",
            "Bring a coat.",
            "",
          ].join("\n"),
        );
      })(),
    );
    const open = async (name: string) => {
      const row = findRow(view.host, name);
      row.focus();
      await key(row, "Enter");
      await settle(() =>
        expect(view.host.querySelector(".con-detail-header")?.textContent).toContain(name),
      );
    };
    await open("Ada Fern");
    await settle(() =>
      expect(view.host.querySelector(".con-recent")?.textContent).toContain("Star party"),
    );
    const links = [...view.host.querySelectorAll<HTMLAnchorElement>(".con-recent a")];
    expect(links[0]?.getAttribute("href")).toMatch(/^\/mail\/t\//);
    expect(links.at(-1)?.textContent).toBe("Search Mail for Ada Fern");
    expect(links.at(-1)?.getAttribute("href")).toMatch(/^\/mail\/search\?q=/);
    await click(button(view.host.querySelector(".con-detail") as Element, "Back to contacts"));
    await open("Amir Vale");
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 600));
    });
    expect(view.host.querySelector(".con-recent")).toBeNull();
    await view.unmount();
  });
  it("lists the next birthdays above all contacts, and only there", async () => {
    const now = new Date();
    const day = `${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
    const view = await setup();
    await act(async () => {
      const model = new ContactsModel(view.fetch, DEMO_ROOT);
      const book = await model.loadAddressBook();
      const entry = (await model.loadPeople(book)).data.find((item) => item.name === "Ada Fern");
      const person = await model.loadContact(entry?.id as string);
      await model.updateContact(book, person, { ...person.data, birthday: `1960-${day}` });
      await env.refresh();
    });
    const strip = () => view.host.querySelector('[aria-label="Upcoming birthdays"]');
    await settle(() => expect(strip()?.textContent).toBe("Ada Fern turns 66 today"));
    await act(async () => env.push("/contacts/starred"));
    await settle(() => expect(strip()).toBeNull());
    await view.unmount();
  });
});

// AUTHORED-BY Claude Opus 5.5
describe("Contacts for someone new", () => {
  const nobody = async () => {
    const seed = (await buildDemoSeed(1000)).filter((file) => !file.path.startsWith("contacts"));
    const pod = createDemoPod({ root: DEMO_ROOT, seed });
    const fetch = vi.fn(pod.fetch);
    env.state = {
      status: "ready",
      session: {
        mode: "demo",
        webId: DEMO_WEBID,
        storageUrl: DEMO_ROOT,
        displayName: "Alice",
        fetch,
        subscribe: pod.subscribe,
        reset: async () => {},
      },
    };
    const view = await mount(h(ContactsApp, null, h(ContactRoute)));
    await settle(() => expect(view.host.textContent).toContain("No contacts yet"));
    return { ...view, fetch, model: new ContactsModel(pod.fetch, DEMO_ROOT) };
  };
  // "Create address book" had to be pressed first, and "New contact" said so once more.
  it("saves a first contact with a new label, and shows its card", async () => {
    const view = await nobody();
    expect(view.host.textContent).not.toMatch(/address book/i);
    await act(async () => env.push("/contacts/new"));
    const form = () => document.querySelector(".con-form") as HTMLFormElement;
    await fill(form().querySelector('[name="name"]') as HTMLInputElement, "Hazel Reed");
    const label = form().querySelector("#con-new-label") as HTMLInputElement;
    await fill(label, "Family");
    await key(label, "Enter");
    expect(env.href).toBe("/contacts/new");
    await act(async () => {
      form().dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    await settle(() =>
      expect(view.host.querySelector(".con-detail-header")?.textContent).toContain("Hazel Reed"),
    );
    await settle(() => expect(view.host.querySelector(".con-save")?.textContent).toBe(""));
    const book = await view.model.loadAddressBook();
    expect((await view.model.loadPeople(book)).data.map(({ name }) => name)).toEqual([
      "Hazel Reed",
    ]);
    expect((await view.model.loadGroups(book)).data.map(({ name }) => name)).toEqual(["Family"]);
    expect(toast.error).not.toHaveBeenCalled();
    // The card shows the label too.
    expect(view.host.querySelector(".con-detail-header")?.parentElement?.textContent).toContain(
      "Family",
    );
  });
  it("keeps a Not duplicates choice made on another device", async () => {
    const view = await setup();
    const file = `${DEMO_ROOT}settings/contacts-preferences.json`;
    await settle(() => expect(view.fetch.mock.calls.map(([url]) => String(url))).toContain(file));
    await act(async () => env.push("/contacts/duplicates"));
    const groups = () => view.host.querySelectorAll(".con-dup-group").length;
    await settle(() => expect(groups()).toBeGreaterThan(0));
    const before = groups();
    await click(button(view.host, "Not duplicates"));
    await settle(() => expect(groups()).toBeLessThan(before));
    const left = groups();
    await settle(() =>
      expect(
        view.fetch.mock.calls.some(
          ([, init]) => init?.method === "PUT" && String(init.body).includes("notDuplicates"),
        ),
      ).toBe(true),
    );
    await view.unmount();
    // Another device: the same pod, and nothing kept in this browser.
    localStorage.clear();
    const other = await mount(h(ContactsApp, null, h(ContactRoute)));
    await settle(() => expect(other.host.querySelectorAll(".con-dup-group")).toHaveLength(left));
  });
  it("opens the new contact form with C, but not while the form is open", async () => {
    const shown = await setup();
    await shown.unmount();
    // The suite's frame has the keyboard shortcuts.
    const view = await mount(h(ShortcutsProvider, null, h(ContactsApp, null, h(ContactRoute))));
    await settle(() => expect(view.host.querySelector("[data-collection-item]")).not.toBeNull());
    await key(view.host.querySelector(".con-list-heading") as Element, "c");
    await settle(() => expect(env.href).toBe("/contacts/new"));
    const push = vi.spyOn(env, "push");
    await key(document.querySelector(".con-form") as Element, "c");
    expect(push).not.toHaveBeenCalled();
    push.mockRestore();
  });
  it("copies a phone number and an address from a card", async () => {
    let view = await setup();
    const writeText = vi.fn(async (_text: string) => {});
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    const model = new ContactsModel(view.fetch, DEMO_ROOT);
    const people = await model.loadPeople(await model.loadAddressBook());
    const loaded = await Promise.all(people.data.map(({ id }) => model.loadContact(id)));
    const withPhone = loaded.find(({ data }) => data.phones?.length)?.data as ContactData;
    const copy = async (name: string, value: string) => {
      const target = () =>
        [...document.querySelectorAll('.con-point [aria-label^="Copy "]')].find((item) =>
          item.getAttribute("aria-label")?.includes(value),
        );
      await click(findRow(view.host, name));
      await settle(() => expect(target()).toBeDefined());
      await click(target() as Element);
    };
    const phone = displayPhone(withPhone.phones?.[0] as string);
    const row = findRow(view.host, withPhone.name);
    expect([...row.querySelectorAll('[dir="ltr"]')].map((item) => item.textContent)).toContain(
      phone,
    );
    await copy(withPhone.name, phone);
    expect(writeText).toHaveBeenLastCalledWith(phone);
    // Nobody in the demo address book has a postal address.
    const street = "1 Mill Lane";
    const somebody = loaded.find(
      ({ data }) => data.name === "Amir Vale",
    ) as (typeof loaded)[number];
    await model.updateContact(await model.loadAddressBook(), somebody, {
      ...somebody.data,
      addresses: [{ kind: "home", street, locality: "Exeter", postalCode: "EX1 1AA" }],
    });
    await view.unmount();
    env.href = "/contacts";
    view = { ...view, ...(await mount(h(ContactsApp, null, h(ContactRoute)))) };
    await settle(() => expect(view.host.querySelector("[data-collection-item]")).not.toBeNull());
    await copy(somebody.data.name, street);
    // As it is written on an envelope, one line after another; the notice stays on one line.
    const lines = writeText.mock.lastCall?.[0].split("\n");
    expect(lines?.[0]).toBe(street);
    expect(lines?.length).toBeGreaterThan(1);
    await settle(() => expect(toast).toHaveBeenLastCalledWith(`Copied ${lines?.join(", ")}`));
  });
  it("prints every listed contact, and only while printing", async () => {
    const view = await setup();
    const rows = () => view.host.querySelectorAll(".con-print tbody tr").length;
    expect(rows()).toBe(0);
    await act(async () => void window.dispatchEvent(new Event("beforeprint")));
    expect(rows()).toBe(40);
    expect(view.host.querySelector(".con-print")?.textContent).toContain("Ada Fern");
    await act(async () => void window.dispatchEvent(new Event("afterprint")));
    expect(rows()).toBe(0);
  });
});
describe("Contacts own-storage profile check", () => {
  it("matches the fetch guard's storage-root containment, so a sibling pod on the same host is not local", () => {
    expect(
      insideStorage("https://host.example/alice/profile/card#me", "https://host.example/alice/"),
    ).toBe(true);
    expect(
      insideStorage("https://host.example/alice/profile/card#me", "https://host.example/alice"),
    ).toBe(true);
    expect(
      insideStorage("https://host.example/alice2/profile/card#me", "https://host.example/alice"),
    ).toBe(false);
    expect(
      insideStorage("https://host.example/alice2/profile/card#me", "https://host.example/alice/"),
    ).toBe(false);
    expect(
      insideStorage("https://host.example/alice/../bob/card#me", "https://host.example/alice/"),
    ).toBe(false);
    expect(
      insideStorage("https://other.example/alice/card#me", "https://host.example/alice/"),
    ).toBe(false);
  });
});
