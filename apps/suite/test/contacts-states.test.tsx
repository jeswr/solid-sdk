// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
import { beforeEach, describe, expect, it, vi } from "vitest";
import { click, h, mount } from "./drive-ui-dom";

const env = vi.hoisted(() => ({
  params: "",
  status: "ready",
  contacts: [] as { id: string; displayName: string }[],
  retry: vi.fn(),
  error: undefined as unknown,
}));
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(env.params),
}));
vi.mock("next/link", () => ({ default: "a" }));
vi.mock("../src/apps/contacts/state/contacts-context", () => ({
  useAddressBook: () => ({
    bookUrl: "https://pod.example/contacts/book.ttl",
    data: { people: [], groups: [] },
  }),
  useContacts: () => ({
    status: env.status,
    error: env.error,
    // There is no address book until something is saved.
    book: null,
    bookUrl: "https://pod.example/contacts/book.ttl",
    data: { people: [], groups: [], incomplete: false },
    contacts: env.contacts,
    labels: () => [],
    retry: env.retry,
  }),
  useStarred: () => ({ stars: new Set(), toggle: vi.fn() }),
  useContactMutations: () => ({}),
}));

import { ContactsList } from "../src/apps/contacts/components/contacts-list";

const list = (path = "/contacts") =>
  h(ContactsList, { path, query: new URLSearchParams(env.params).get("q") ?? "", onOpen: vi.fn() });
beforeEach(() => {
  env.params = "";
  env.status = "ready";
  // A browser's own network failure, unless a test sets another error.
  env.error = new TypeError("Failed to fetch");
  env.contacts = [];
  vi.clearAllMocks();
});

describe("Contacts empty and error states", () => {
  it("explains first use with a decorative people icon and New contact and Import actions", async () => {
    const { host } = await mount(list());
    const empty = host.querySelector('.suite-async-state[role="status"]');
    expect(empty?.querySelector("h2")?.textContent).toBe("No contacts yet");
    expect(empty?.querySelector("p")?.textContent).toBe(
      "Add the people you know, or import them from Google, iPhone or Outlook.",
    );
    expect(empty?.querySelector('.suite-async-tile[aria-hidden="true"] svg')).not.toBeNull();
    const actions = empty?.querySelectorAll("a") ?? [];
    expect([...actions].map((action) => action.textContent)).toEqual(["New contact", "Import"]);
    expect(actions?.[0]?.getAttribute("href")).toBe("/contacts/new");
    expect(actions?.[0]?.getAttribute("data-variant")).toBe("default");
    expect(actions?.[1]?.getAttribute("href")).toBe("/contacts/import");
    expect(actions?.[1]?.getAttribute("data-variant")).toBe("outline");
    expect(host.querySelector("table")).toBeNull();
  });

  it("explains an empty search and clears only the query, keeping the current view and filters", async () => {
    env.params = "q=nobody&created=one,two";
    const { host } = await mount(list("/contacts/starred"));
    expect(host.querySelector("h2")?.textContent).toBe("No matches");
    expect(host.querySelector(".suite-async-state p")?.textContent).toBe(
      "Try another search or label.",
    );
    expect(host.querySelector(".con-list-heading [role='status']")?.textContent).toBe(
      "0 contacts matching “nobody”",
    );
    const clear = host.querySelector(".suite-async-actions a");
    expect(clear?.textContent).toBe("Clear search");
    expect(clear?.getAttribute("href")).toBe("/contacts/starred?created=one%2Ctwo");
    expect(host.textContent).not.toContain("No contacts yet");
    expect(host.querySelector('a[href="/contacts/import"]')).toBeNull();
  });

  it("keeps the first-run actions out of an empty Starred view", async () => {
    const { host } = await mount(list("/contacts/starred"));
    expect(host.querySelector("h2")?.textContent).toBe("No starred contacts yet");
    expect(host.textContent).toContain("Star a contact to find them here.");
    expect(host.querySelector('a[href="/contacts/new"]')).not.toBeNull();
    expect(host.querySelector('a[href="/contacts/import"]')).toBeNull();
  });

  // A new person had to press "Create address book" first, and phones had no + until then.
  it("has a + for phones on an empty list, and nothing to set up", async () => {
    const { host } = await mount(list());
    const add = host.querySelector(".con-new-contact");
    expect(add?.getAttribute("href")).toBe("/contacts/new");
    expect(add?.textContent).toBe("New contact");
    // Wider than a phone, New contact in the middle of the page is enough.
    expect(add?.classList).toContain("con-only-phone");
    expect(host.textContent).not.toMatch(/address book/i);
    expect(host.querySelector(".con-list-heading [role='status']")?.textContent).toBe("0 contacts");
  });

  it("announces a load failure in plain English and retries without presenting an empty book", async () => {
    env.status = "error";
    const { host } = await mount(list());
    const alert = host.querySelector('[role="alert"]');
    expect(alert?.querySelector("h2")?.textContent).toBe("Can't reach your storage");
    expect(alert?.querySelector("p")?.textContent).toBe(
      "We couldn't load your contacts. Check your connection and try again.",
    );
    expect(host.textContent).not.toContain("No contacts yet");
    const retry = alert?.querySelector("button");
    expect(retry?.textContent).toBe("Retry");
    // The explanation is read before the button it explains (PR 562 F6).
    const explanation = alert?.querySelector("p") as Element;
    expect(
      explanation.compareDocumentPosition(retry as Element) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(alert?.querySelectorAll("button")).toHaveLength(1);
    // It is ErrorState's body, so it also describes the alert.
    const body = explanation.parentElement as Element;
    expect(body.className).toBe("suite-error-body");
    expect(alert?.getAttribute("aria-describedby")).toBe(body.id);
    await click(retry as HTMLButtonElement);
    expect(env.retry).toHaveBeenCalledOnce();
  });

  it("names a refused load as an access problem, not a connection one, and still offers Retry (PR 562 F5)", async () => {
    env.status = "error";
    env.error = Object.assign(new Error("private detail"), { status: 403 });
    const { host } = await mount(list());
    const alert = host.querySelector('[role="alert"]');
    expect(alert?.querySelector("h2")?.textContent).toBe("You don't have access to this");
    expect(alert?.querySelector("p")?.textContent).toBe("We couldn't load your contacts.");
    expect(alert?.textContent).not.toContain("private detail");
    await click(
      [...(alert?.querySelectorAll("button") ?? [])].find(
        (button) => button.textContent === "Retry",
      ) as HTMLButtonElement,
    );
    expect(env.retry).toHaveBeenCalledOnce();
  });

  it("moves focus to the main region when Retry replaces the alert that held it (PR 562 F10)", async () => {
    const main = document.createElement("main");
    main.id = "main-content";
    main.tabIndex = -1;
    document.body.append(main);
    const outside = document.createElement("button");
    document.body.append(outside);
    try {
      env.status = "error";
      const view = await mount(list());
      (view.host.querySelector('[role="alert"] button') as HTMLButtonElement).focus();
      env.status = "loading";
      await view.render(list());
      expect(view.host.querySelector('[role="alert"]')).toBeNull();
      expect(document.activeElement).toBe(main);
      // Focus that was elsewhere stays where the person put it.
      env.status = "error";
      await view.render(list());
      outside.focus();
      env.status = "ready";
      await view.render(list());
      expect(document.activeElement).toBe(outside);
      await view.unmount();
    } finally {
      main.remove();
      outside.remove();
    }
  });

  it("shows loading instead of an empty state while contacts are being fetched", async () => {
    env.status = "loading";
    const { host } = await mount(list());
    expect(host.querySelector('[aria-label="Loading contacts"]')).not.toBeNull();
    expect(host.querySelector(".suite-async-state")).toBeNull();
  });

  it("gives no count while loading or after a load failure", async () => {
    const count = (host: Element) =>
      host.querySelector(".con-list-heading [role='status']")?.textContent;
    for (const status of ["loading", "error"]) {
      env.status = status;
      const view = await mount(list());
      // The live region stays mounted, empty: "0 contacts" beside the alert would be false.
      expect(count(view.host)).toBe("");
      await view.unmount();
    }
    env.status = "ready";
    expect(count((await mount(list())).host)).toBe("0 contacts");
  });

  it("counts one contact in the singular", async () => {
    env.contacts = [{ id: "https://pod.example/contacts/ada.ttl#this", displayName: "Ada Fern" }];
    // The table needs a pointer media query jsdom does not provide.
    const scope = globalThis as { matchMedia?: unknown };
    scope.matchMedia = () => ({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    });
    const one = await mount(list());
    expect(one.host.querySelector(".con-list-heading [role='status']")?.textContent).toBe(
      "1 contact",
    );
    await one.unmount();
    env.params = "q=Ada";
    const found = await mount(list());
    expect(found.host.querySelector(".con-list-heading [role='status']")?.textContent).toBe(
      "1 contact matching “Ada”",
    );
    await found.unmount();
    delete scope.matchMedia;
  });

  it("explains an Imported contacts view whose contacts are gone, without first-run copy", async () => {
    env.params = "created=one,two";
    const { host } = await mount(list());
    expect(host.querySelector("h1")?.textContent).toBe("Imported contacts");
    expect(host.querySelector("h2")?.textContent).toBe("No matches");
    expect(host.querySelector(".suite-async-state p")?.textContent).toBe(
      "These imported contacts aren't here any more.",
    );
    expect(host.textContent).not.toContain("No contacts yet");
    expect(host.querySelector('a[href="/contacts/import"]')).toBeNull();
  });

  it("keeps the other filters in Clear search on a browser without URLSearchParams.size", async () => {
    const size = Object.getOwnPropertyDescriptor(URLSearchParams.prototype, "size");
    Object.defineProperty(URLSearchParams.prototype, "size", {
      configurable: true,
      get: () => undefined,
    });
    try {
      env.params = "q=nobody&created=one,two";
      const { host } = await mount(list());
      expect(host.querySelector(".suite-async-actions a")?.getAttribute("href")).toBe(
        "/contacts?created=one%2Ctwo",
      );
    } finally {
      if (size) Object.defineProperty(URLSearchParams.prototype, "size", size);
    }
  });
});
