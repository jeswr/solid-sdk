// AUTHORED-BY Claude Opus 5.5
import { beforeEach, describe, expect, it, vi } from "vitest";
import { click, h, mount } from "./drive-ui-dom";

const env = vi.hoisted(() => ({ photo: undefined as string | undefined }));
vi.mock("next/link", () => ({ default: "a" }));
vi.mock("../src/apps/contacts/state/contacts-context", () => ({
  useContact: () => ({
    status: "ready",
    data: { people: [], groups: [], incomplete: false },
    contact: {
      url: "https://pod.example/contacts/people/mira.ttl",
      data: { name: "Mira", ...(env.photo ? { photo: env.photo } : {}) },
    },
  }),
  useContactMutations: () => ({}),
  useStarred: () => ({ stars: new Set(), toggle: vi.fn() }),
}));
vi.mock("../src/apps/contacts/state/use-usage", () => ({ useUsage: () => ({ record: vi.fn() }) }));
vi.mock("../src/apps/contacts/components/contact-export", () => ({ ContactExport: () => null }));
vi.mock("../src/apps/contacts/components/contact-profile", () => ({ ContactProfile: () => null }));

import { ContactDetail } from "../src/apps/contacts/components/contact-detail";

const detail = () => h(ContactDetail, { contactRef: "mira", onClose: vi.fn() });
const showPhoto = (host: Element) =>
  [...host.querySelectorAll("button")].find((button) => button.textContent === "Show photo");

const requested: string[] = [];

beforeEach(() => {
  env.photo = undefined;
  requested.length = 0;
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

  it("offers nothing when the contact has no photo", async () => {
    const { host } = await mount(detail());
    expect(showPhoto(host)).toBeUndefined();
  });
});
