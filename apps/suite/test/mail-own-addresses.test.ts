// AUTHORED-BY Claude Opus 5.5
// biome-ignore-all lint/style/noNonNullAssertion: Tests establish fixture entries before use.
import type { ComponentProps } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MailClient, mailErrorMessage } from "../src/apps/mail/lib/client";
import {
  editOwnerAddresses,
  MAX_OWNER_ADDRESSES,
  MailError,
  OwnerAddressLimitError,
  readOwnerAddresses,
  recordOwnerAddresses,
  settingsDocument,
} from "../src/apps/mail/lib/model";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { act, click, h, mount } from "./drive-ui-dom";

const mocks = vi.hoisted(() => ({ invalidate: vi.fn(), toast: vi.fn() }));
vi.mock("next/link", () => ({ default: (props: ComponentProps<"a">) => h("a", props) }));
vi.mock("@jeswr/suite-ui", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  toast: mocks.toast,
}));
const session = {
  mode: "demo",
  webId: "https://mail.example/me",
  storageUrl: "https://mail.example/",
};
vi.mock("../src/apps/mail/state/mail-context", () => ({
  useMail: () => ({
    client,
    account: "personal",
    session,
    invalidate: mocks.invalidate,
  }),
}));

import { MailSettings } from "../src/apps/mail/components/settings";

const root = "https://own.demo.pod/";
const account = "personal";
let client: MailClient;
beforeEach(() => {
  vi.clearAllMocks();
  client = new MailClient(createDemoPod({ root }).fetch, root);
});

describe("editOwnerAddresses", () => {
  it("adds and removes on the stored list, keeping addresses recorded meanwhile", async () => {
    const mailRoot = client.root(account);
    await recordOwnerAddresses(client.store, mailRoot, ["a@example.org", "b@example.org"]);
    await editOwnerAddresses(client.store, mailRoot, {
      add: [" C@Example.org ", "c@example.org", ""],
      remove: ["A@example.org"],
    });
    expect(await readOwnerAddresses(client.store, mailRoot)).toEqual([
      "b@example.org",
      "c@example.org",
    ]);
    // A change that changes nothing writes nothing.
    const save = vi.spyOn(client.store, "save");
    await editOwnerAddresses(client.store, mailRoot, { add: ["b@example.org"] });
    await editOwnerAddresses(client.store, mailRoot, {});
    expect(save).not.toHaveBeenCalled();
    // A conflict re-reads the document: an import's address recorded meanwhile survives.
    save.mockImplementationOnce(async () => {
      save.mockRestore();
      await recordOwnerAddresses(client.store, mailRoot, ["import@example.org"]);
      throw new MailError("conflict", 412);
    });
    await editOwnerAddresses(client.store, mailRoot, { remove: ["b@example.org"] });
    expect(await readOwnerAddresses(client.store, mailRoot)).toEqual([
      "c@example.org",
      "import@example.org",
    ]);
  });
  it("fails closed past the limit instead of dropping addresses", async () => {
    const mailRoot = client.root(account);
    const many = Array.from({ length: MAX_OWNER_ADDRESSES }, (_, i) => `p${i}@example.org`);
    await editOwnerAddresses(client.store, mailRoot, { add: many });
    const error = await editOwnerAddresses(client.store, mailRoot, {
      add: ["extra@example.org"],
    }).catch((failure: unknown) => failure);
    expect(error).toBeInstanceOf(OwnerAddressLimitError);
    expect((error as OwnerAddressLimitError).code).toBe("too-many-addresses");
    expect(mailErrorMessage(error)).toBe(
      `An account keeps at most ${MAX_OWNER_ADDRESSES} of your own addresses.`,
    );
    // Swapping one address for another at the limit is fine.
    await editOwnerAddresses(client.store, mailRoot, {
      add: ["extra@example.org"],
      remove: ["p0@example.org"],
    });
    expect(await readOwnerAddresses(client.store, mailRoot)).toContain("extra@example.org");
  });
  it("rejects anything but a bare address in the client before writing", async () => {
    const save = vi.spyOn(client.store, "save");
    await expect(
      client.editOwnerAddresses(account, { add: ["Sam <sam@example.org>"] }),
    ).rejects.toThrow(`"Sam <sam@example.org>" isn't an email address.`);
    await expect(client.editOwnerAddresses(account, { add: [" not an address "] })).rejects.toThrow(
      `"not an address" isn't an email address.`,
    );
    expect(save).not.toHaveBeenCalled();
    expect(await client.editOwnerAddresses(account, { add: [" Sam@Example.org "] })).toEqual([
      "sam@example.org",
    ]);
    expect(await client.editOwnerAddresses(account, { remove: ["sam@example.org"] })).toEqual([]);
  });
});

async function settle() {
  for (let i = 0; i < 5; i++) await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
}
function button(host: HTMLElement, text: string) {
  const found = [...host.querySelectorAll("button")].find(
    (b) => b.textContent === text || b.getAttribute("aria-label") === text,
  );
  if (!found) throw new Error(`Missing button ${text}`);
  return found;
}
async function type(input: HTMLInputElement, value: string) {
  await act(() => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set?.call(
      input,
      value,
    );
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function submit(host: HTMLElement) {
  await act(() => {
    host
      .querySelector("form")!
      .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
  await settle();
}
const listed = (host: HTMLElement) =>
  [...host.querySelectorAll(".mail-own-addresses li span")].map((node) => node.textContent);

describe("MailSettings", () => {
  it("lists, adds and removes the account's own addresses", async () => {
    await recordOwnerAddresses(client.store, client.root(account), ["sam@example.net"]);
    const view = await mount(h(MailSettings));
    await settle();
    expect(view.host.querySelector("h1, h2")?.textContent).toBe("Mail settings");
    expect(listed(view.host)).toEqual(["sam@example.net"]);
    const input = view.host.querySelector("input") as HTMLInputElement;
    // An empty field does nothing.
    await submit(view.host);
    expect(mocks.toast).not.toHaveBeenCalled();
    await type(input, "Sam <sam@example.org>");
    await submit(view.host);
    const alert = view.host.querySelector('[role="alert"]');
    expect(alert?.textContent).toBe(`"Sam <sam@example.org>" isn't an email address.`);
    expect(document.activeElement).toBe(alert);
    expect(input.getAttribute("aria-invalid")).toBe("true");
    await type(input, "Sam@Example.org");
    await submit(view.host);
    expect(view.host.querySelector('[role="alert"]')).toBeNull();
    expect(listed(view.host)).toEqual(["sam@example.net", "sam@example.org"]);
    expect(input.value).toBe("");
    expect(mocks.toast).toHaveBeenCalledWith("Address added");
    expect(mocks.invalidate).toHaveBeenCalled();
    await click(button(view.host, "Remove sam@example.net"));
    await settle();
    expect(listed(view.host)).toEqual(["sam@example.org"]);
    expect(mocks.toast).toHaveBeenCalledWith("Address removed");
    await click(button(view.host, "Remove sam@example.org"));
    await settle();
    expect(view.host.textContent).toContain("No addresses yet.");
    await view.unmount();
  });
  it("keeps a signature as it is typed, and says when the browser can't", async () => {
    const box = (host: HTMLElement) => host.querySelector("textarea") as HTMLTextAreaElement;
    const write = (host: HTMLElement, value: string) =>
      act(() => {
        const { set } = Object.getOwnPropertyDescriptor(
          window.HTMLTextAreaElement.prototype,
          "value",
        )!;
        set?.call(box(host), value);
        box(host).dispatchEvent(new Event("input", { bubbles: true }));
      });
    const view = await mount(h(MailSettings));
    await settle();
    await write(view.host, "Sam Owner");
    expect(view.host.textContent).toContain("Saved");
    const full = vi
      .spyOn(Object.getPrototypeOf(localStorage) as Storage, "setItem")
      .mockImplementation(() => {
        throw new DOMException("Full", "QuotaExceededError");
      });
    await write(view.host, "Sam Owner, plot 12");
    expect(view.host.textContent).toContain("doesn't let Mail keep a signature");
    full.mockRestore();
    await view.unmount();
    const again = await mount(h(MailSettings));
    await settle();
    expect(box(again.host).value).toBe("Sam Owner");
    await again.unmount();
  });
  it("disables adding at the limit", async () => {
    await editOwnerAddresses(client.store, client.root(account), {
      add: Array.from({ length: MAX_OWNER_ADDRESSES }, (_, i) => `p${i}@example.org`),
    });
    const view = await mount(h(MailSettings));
    await settle();
    expect((view.host.querySelector("input") as HTMLInputElement).disabled).toBe(true);
    expect(view.host.textContent).toContain(
      `An account keeps at most ${MAX_OWNER_ADDRESSES} of your addresses.`,
    );
    await view.unmount();
  });
  it("ignores a second change while one is saving", async () => {
    const view = await mount(h(MailSettings));
    await settle();
    let release: () => void = () => undefined;
    const edit = vi.spyOn(client, "editOwnerAddresses").mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = () => resolve(["a@example.org"]);
        }),
    );
    await type(view.host.querySelector("input") as HTMLInputElement, "a@example.org");
    // Enter in the field submits even while the button is disabled.
    await submit(view.host);
    await submit(view.host);
    expect(edit).toHaveBeenCalledTimes(1);
    await act(() => release());
    await settle();
    expect(listed(view.host)).toEqual(["a@example.org"]);
    await view.unmount();
  });
  it("says why the list didn't load and retries", async () => {
    const read = vi
      .spyOn(client, "ownerAddresses")
      .mockRejectedValueOnce(new MailError("http", 500));
    const view = await mount(h(MailSettings));
    await settle();
    expect(view.host.querySelector('[role="alert"]')?.textContent).toBe(
      "Can't reach your storage. Try again.",
    );
    await click(button(view.host, "Retry"));
    await settle();
    expect(read).toHaveBeenCalledTimes(2);
    expect(view.host.querySelector('[role="alert"]')).toBeNull();
    expect(view.host.textContent).toContain("No addresses yet.");
    // An answer that arrives after the page is gone is dropped.
    let late: (value: string[]) => void = () => undefined;
    read.mockImplementationOnce(() => new Promise((resolve) => (late = resolve)));
    const gone = await mount(h(MailSettings));
    expect(gone.host.querySelector('[role="status"]')?.textContent).toBe("Loading your addresses…");
    await gone.unmount();
    late(["x@example.org"]);
    let fail: (reason: unknown) => void = () => undefined;
    read.mockImplementationOnce(() => new Promise((_, reject) => (fail = reject)));
    const failed = await mount(h(MailSettings));
    await failed.unmount();
    fail(new MailError("http", 500));
    await settle();
    await view.unmount();
  });
});

it("keeps the actual signature editor usable after a refusal and offers both conflicting texts", async () => {
  localStorage.clear();
  const view = await mount(h(MailSettings));
  try {
    await settle();
    const field = view.host.querySelector("textarea")!;
    const write = (text: string) =>
      act(() => {
        Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")!.set?.call(
          field,
          text,
        );
        field.dispatchEvent(new Event("input", { bubbles: true }));
      });
    const flush = async () => {
      await act(() => window.dispatchEvent(new Event("focus")));
      await settle();
    };
    const url = settingsDocument(client.root(account));
    const signature = async () =>
      (await client.store.load(url)).mailbox.findSettings(url)?.signature;
    vi.spyOn(client.store, "saveVersion").mockRejectedValueOnce(new MailError("forbidden", 403));
    await write("First line\nSecond line");
    await flush();
    expect(view.host.querySelector('[role="alert"]')?.textContent).toContain(
      "You don't have access",
    );
    expect(field.value).toBe("First line\nSecond line");
    await click(button(view.host, "Retry"));
    await settle();
    expect(await signature()).toBe(field.value);
    expect(view.host.querySelector('[role="alert"]')).toBeNull();
    const changed = await client.store.load(url);
    const long = "B".repeat(2000);
    changed.mailbox.createSettings(url).signature = long;
    await client.store.save(changed);
    await write("Here");
    await flush();
    expect(field.value).toBe("Here");
    expect(view.host.querySelector("pre")?.textContent).toBe(long);
    expect(button(view.host, "Keep my text")).toBeTruthy();
    await click(button(view.host, "Use the pod version"));
    expect(field.value).toBe(long);
    expect(await signature()).toBe(long);
    expect(view.host.querySelector("pre")).toBeNull();
  } finally {
    await view.unmount();
    localStorage.clear();
  }
});
