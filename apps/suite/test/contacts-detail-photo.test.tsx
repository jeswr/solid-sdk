// AUTHORED-BY Claude Opus 5.5
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, click, h, mount } from "./drive-ui-dom";

const env = vi.hoisted(() => ({
  photo: undefined as string | undefined,
  photos: undefined as object | undefined,
  gone: false,
  role: undefined as string | undefined,
}));
vi.mock("next/link", () => ({ default: "a" }));
vi.mock("../src/apps/contacts/state/contacts-context", () => ({
  useContact: () => ({
    status: "ready",
    data: { people: [], groups: [], incomplete: false },
    contact: env.gone
      ? undefined
      : {
          url: "https://pod.example/contacts/people/mira.ttl",
          data: { name: "Mira", role: env.role, ...(env.photo ? { photo: env.photo } : {}) },
        },
  }),
  useContactMutations: () => ({ photos: env.photos, delete: async () => {} }),
  useStarred: () => ({ stars: new Set(), toggle: vi.fn() }),
}));
vi.mock("../src/apps/contacts/state/use-usage", () => ({ useUsage: () => ({ record: vi.fn() }) }));
vi.mock("../src/apps/contacts/components/contact-export", () => ({
  downloadContacts: () => {},
}));
vi.mock("../src/apps/contacts/components/contact-share", () => ({ ContactShare: () => null }));
vi.mock("../src/apps/contacts/components/contact-profile", () => ({ ContactProfile: () => null }));

import { ContactDetail } from "../src/apps/contacts/components/contact-detail";

const detail = () => h(ContactDetail, { contactRef: "mira", onClose: vi.fn() });
const showPhoto = (host: Element) =>
  [...host.querySelectorAll("button")].find((button) => button.textContent === "Show photo");

const requested: string[] = [];
const images: HTMLImageElement[] = [];

beforeEach(() => {
  env.photo = undefined;
  env.photos = undefined;
  env.gone = false;
  env.role = undefined;
  requested.length = 0;
  images.length = 0;
  // Record every image address the page asks the browser to load.
  const image = window.HTMLImageElement.prototype;
  const src = Object.getOwnPropertyDescriptor(image, "src");
  Object.defineProperty(image, "src", {
    configurable: true,
    get() {
      return src?.get?.call(this);
    },
    set(value: string) {
      requested.push(value);
      images.push(this);
      src?.set?.call(this, value);
    },
  });
});

describe("a contact's photo loads only when asked (review L8)", () => {
  it("does not fetch the photo on open, and loads it after Show photo", async () => {
    env.photo = "https://tracker.example/p.png";
    const { host } = await mount(detail());
    expect(host.querySelector("img")).toBeNull();
    expect(requested).toEqual([]);
    const button = showPhoto(host);
    expect(button).toBeDefined();
    await click(button as Element);
    expect(showPhoto(host)).toBeUndefined();
    expect(requested).toEqual(["https://tracker.example/p.png"]);
  });

  it("keeps the button, and so the focus, and says when the photo can't be loaded", async () => {
    env.photo = "https://tracker.example/gone.png";
    const { host } = await mount(detail());
    const button = showPhoto(host) as HTMLButtonElement;
    button.focus();
    await click(button);
    expect(button.isConnected).toBe(true);
    expect(button.textContent).toBe("Hide photo");
    expect(document.activeElement).toBe(button);
    await act(async () => {
      images.at(-1)?.dispatchEvent(new Event("error"));
    });
    expect(button.textContent).toBe("Show photo");
    expect(host.querySelector('.con-detail-header [role="status"]')?.textContent).toBe(
      "The photo couldn't be loaded.",
    );
    // Trying again clears the message.
    await click(button);
    expect(host.querySelector('.con-detail-header [role="status"]')?.textContent).toBe("");
    await click(button);
    expect(button.textContent).toBe("Show photo");
  });

  it("offers nothing when the contact has no photo", async () => {
    const { host } = await mount(detail());
    expect(showPhoto(host)).toBeUndefined();
  });

  it("shows one in the person's own storage at once, without asking any other host", async () => {
    env.photo = "https://pod.example/contacts/photos/1.jpg";
    env.photos = {
      holds: (url: string) => url.startsWith("https://pod.example/"),
      subscribe: () => () => {},
      get: (url: string) => (url === env.photo ? "blob:1" : undefined),
    };
    const { host } = await mount(detail());
    expect(showPhoto(host)).toBeUndefined();
    expect(new Set(requested)).toEqual(new Set(["blob:1"]));
  });
});

describe("a contact that goes away", () => {
  const card = (contactRef: string, onDeleted = () => {}) =>
    h(ContactDetail, { contactRef, onClose: vi.fn(), onDeleted });
  it("isn't called missing while its card closes after Delete, but is for a dead link", async () => {
    const view = await mount(card("mira"));
    const trigger = view.host.querySelector('[aria-label="More for Mira"]') as HTMLElement;
    trigger.focus();
    await act(async () => {
      trigger.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    const item = [...document.querySelectorAll('[role="menuitem"]')].find(
      (element) => element.textContent === "Delete",
    );
    await click(item as Element);
    env.gone = true;
    await view.render(card("mira"));
    expect(view.host.textContent).not.toContain("Contact not found");
    await view.render(card("somebody-else"));
    expect(view.host.textContent).toContain("Contact not found");
    await view.unmount();
  });
});

it("shows a role entered in SolidOS when there is no job title", async () => {
  env.role = "Director";
  const { host } = await mount(detail());
  expect(host.querySelector(".con-detail-header")?.textContent).toContain("Director");
});
