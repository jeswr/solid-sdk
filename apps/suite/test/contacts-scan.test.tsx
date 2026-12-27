// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Found } from "../src/apps/wallet/lib/code-engine";
import type { PodSession } from "../src/lib/session/types";
import { act, click, mount } from "./drive-ui-dom";

const env = vi.hoisted(() => ({
  active: vi.fn(() => true),
  replace: vi.fn(),
  wide: false,
  book: {} as Record<string, unknown>,
  read: vi.fn(),
  open: vi.fn(),
  create: vi.fn(async (_data: unknown, url: string) => `${url}#this`),
  createLabel: vi.fn(
    async (name: string) => `https://pod.example/contacts/groups/${name}.ttl#this`,
  ),
  setLabel: vi.fn(),
  savePhoto: vi.fn(async (_blob: Blob) => "https://pod.example/contacts/photos/stored.png"),
}));
vi.mock("@/lib/session/pod-session", () => ({
  usePodSessionState: () => ({ status: "ready", session }),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: env.replace }),
  useSearchParams: () => new URLSearchParams(env.replace.mock.calls[0]?.[0]?.split("?")[1]),
}));
vi.mock("next/link", () => ({
  default: ({ href, children }: { href: string; children: ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));
vi.mock("@/apps/wallet/lib/code-engine", () => ({ readCode: env.read }));
vi.mock("@/apps/wallet/lib/code-picture", () => ({
  pixelsOf: () => ({}),
  pixelsOfPhoto: env.open,
  freeCanvas: () => {},
}));
vi.mock("../src/apps/contacts/state/contacts-context", () => ({
  useAddressBook: () => env.book,
  useContact: () => env.book,
  useContactMutations: () => ({ ...env, addressBookUrl: "https://pod.example/contacts/book.ttl" }),
}));
vi.mock("@jeswr/suite-ui", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  toast: vi.fn(),
}));

import { toast } from "@jeswr/suite-ui";
import { ContactEditor } from "../src/apps/contacts/components/contact-form";
import { ContactScan } from "../src/apps/contacts/components/contact-scan";
import { clearScanned, handScanned, scanned } from "../src/apps/contacts/state/scanned";

const BOOK = "https://pod.example/contacts/";
const session: PodSession = {
  active: env.active,
  mode: "demo",
  storageUrl: "https://pod.example/",
  webId: "https://pod.example/profile/card#me",
  displayName: "Alice",
  fetch: vi.fn(),
  subscribe: () => () => {},
  reset: async () => {},
};
const ready = (...people: object[]) => ({
  status: "ready",
  bookUrl: `${BOOK}book.ttl`,
  data: {
    people: people.map((data, index) => ({ url: `${BOOK}people/${index}/index.ttl`, data })),
    groups: [{ url: `${BOOK}groups/family.ttl`, data: { name: "Family" } }],
  },
});
const holds = (content: string): Found => ({ state: "found", code: `qrCode:${content}` });
let view: Awaited<ReturnType<typeof mount>>;
beforeEach(() => {
  vi.clearAllMocks();
  env.active.mockReturnValue(true);
  vi.stubGlobal("HTMLFormElement", window.HTMLFormElement);
  clearScanned(session);
  env.book = ready();
  env.wide = false;
  env.read.mockReset().mockResolvedValue({ state: "none" });
  env.open.mockReset().mockResolvedValue({});
  const media = () => ({
    matches: env.wide,
    addEventListener() {},
    removeEventListener() {},
  });
  vi.stubGlobal("matchMedia", media);
});
afterEach(async () => {
  await view.unmount();
  Reflect.deleteProperty(navigator, "mediaDevices");
});
const show = async () => {
  view = await mount(<ContactScan />);
};
const button = (text: string) => {
  const found = [...document.querySelectorAll("button")].find(
    (one) => (one.getAttribute("aria-label") ?? one.textContent)?.trim() === text,
  );
  if (!found) throw new Error(`Missing button ${text}`);
  return found;
};
const photo = (label: string) => {
  const found = [...document.querySelectorAll("label")].find(
    (one) => one.textContent?.trim() === label,
  );
  if (!found) throw new Error(`Missing ${label}`);
  return found.querySelector("input") as HTMLInputElement;
};
const choose = (label = "From a photo") =>
  act(async () => {
    const input = photo(label);
    Object.defineProperty(input, "files", {
      configurable: true,
      value: [new File(["x"], "code.png", { type: "image/png" })],
    });
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
const alertText = () => document.querySelector('[role="alert"]')?.textContent ?? "";
const says = (text: string) =>
  vi.waitFor(async () => {
    await act(async () => {});
    expect(document.body.textContent).toContain(text);
  });
const scanUrl = /^\/contacts\/new\?scan=([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})$/;
const scanId = () => scanUrl.exec(env.replace.mock.calls[0]?.[0])?.[1] ?? "";
const handedOver = () =>
  vi.waitFor(async () => {
    await act(async () => {});
    expect(env.replace).toHaveBeenCalledWith(expect.stringMatching(scanUrl));
  });
/** A camera that is allowed. */
function camera() {
  const stop = vi.fn();
  const getUserMedia = vi.fn(async () => ({ getTracks: () => [{ stop }] }));
  Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia } });
  vi.spyOn(window.HTMLMediaElement.prototype, "play").mockResolvedValue();
  vi.spyOn(window.HTMLVideoElement.prototype, "videoWidth", "get").mockReturnValue(640);
  return { stop, getUserMedia };
}

it.each([false, true])("fills in a new contact from a photo (wide: %s)", async (wide) => {
  env.wide = wide;
  await show();
  // The list stays behind a panel on a wide screen, and a phone has the page to itself.
  expect(!!document.querySelector('[role="dialog"]')).toBe(wide);
  env.read.mockResolvedValue(holds("MECARD:N:Fern,Ada;EMAIL:ada@example.org;;"));
  await choose();
  await handedOver();
  expect(scanned(session, scanId())?.data).toMatchObject({
    name: "Ada Fern",
    emails: ["mailto:ada@example.org"],
  });
  expect(env.replace).toHaveBeenCalledTimes(1);
  expect(toast).not.toHaveBeenCalled();
});
it("closes to the contacts from the panel", async () => {
  env.wide = true;
  await show();
  await click(button("Close"));
  expect(env.replace).toHaveBeenCalledWith("/contacts");
});
const pixel =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
async function scanCard(photo: string) {
  await show();
  env.read.mockResolvedValue(
    holds(
      [
        "BEGIN:VCARD",
        "VERSION:3.0",
        "FN:Ada",
        "CATEGORIES:family,School,school,Starred",
        `PHOTO;ENCODING=b;TYPE=PNG:${photo}`,
        "END:VCARD",
        "",
      ].join("\r\n"),
    ),
  );
  await choose();
  await handedOver();
  await view.render(<ContactEditor />);
}
const ticks = () => [...view.host.querySelectorAll<HTMLInputElement>(".con-label-option input")];
it("brings a photo, an existing label and a new label through the scanner and Save", async () => {
  await scanCard(pixel);
  expect(ticks().map((input) => [input.labels?.[0]?.textContent, input.checked])).toEqual([
    ["Family", true],
    ["School", true],
  ]);
  expect(view.host.textContent).toContain("Starred");
  expect(button("Remove photo")).toBeDefined();
  expect(env.create).not.toHaveBeenCalled();
  expect(env.savePhoto).not.toHaveBeenCalled();
  await click(button("Save contact"));
  await vi.waitFor(() => expect(env.setLabel).toHaveBeenCalledTimes(2));
  expect(env.createLabel).toHaveBeenCalledExactlyOnceWith("School");
  const id = `${env.create.mock.calls[0]?.[1]}#this`;
  expect(env.setLabel.mock.calls).toEqual([
    [id, `${BOOK}groups/family.ttl#this`, true],
    [id, `${BOOK}groups/School.ttl#this`, true],
  ]);
  const picture = env.savePhoto.mock.calls[0]?.[0] as Blob;
  expect(picture.type).toBe("image/png");
  expect(Buffer.from(await picture.arrayBuffer()).toString("base64")).toBe(pixel);
  expect(env.create.mock.calls[0]?.[0]).toMatchObject({
    name: "Ada",
    photo: `${BOOK}photos/stored.png`,
  });
});
it("lets someone leave out the suggested photo and labels before saving", async () => {
  await scanCard(pixel);
  await click(button("Remove photo"));
  for (const input of ticks()) await click(input);
  await click(button("Save contact"));
  await vi.waitFor(() => expect(env.create).toHaveBeenCalledOnce());
  expect(env.savePhoto).not.toHaveBeenCalled();
  expect(env.createLabel).not.toHaveBeenCalled();
  expect(env.setLabel).not.toHaveBeenCalled();
  expect(env.create.mock.calls[0]?.[0]).not.toHaveProperty("photo");
});
it("warns about a damaged photo before Save and keeps the labels", async () => {
  await scanCard("SGVsbG8=");
  expect(view.host.textContent).toContain("The photo in the code couldn't be read.");
  expect(ticks()).toHaveLength(2);
  expect(env.create).not.toHaveBeenCalled();
});
it("reads with the camera, and lets go of it", async () => {
  const { stop } = camera();
  await show();
  env.read.mockResolvedValueOnce({ state: "none" }).mockResolvedValue(holds("tel:+442079460001"));
  await click(button("Scan with the camera"));
  await handedOver();
  expect(scanned(session, scanId())?.data.phones).toEqual(["tel:+442079460001"]);
  expect(stop).toHaveBeenCalled();
});
it("stops the camera when asked, and when the page is left", async () => {
  const { stop } = camera();
  await show();
  await click(button("Scan with the camera"));
  await says("Point the camera at the whole code.");
  await click(button("Stop scanning"));
  expect(stop).toHaveBeenCalledTimes(1);
  await vi.waitFor(() => expect(document.activeElement?.getAttribute("role")).toBe("group"));
  await click(button("Scan with the camera"));
  await says("Point the camera at the whole code.");
  await view.render(null);
  expect(stop).toHaveBeenCalledTimes(2);
});
it("names Contacts, not the Wallet, when the camera is refused", async () => {
  const { getUserMedia } = camera();
  getUserMedia.mockRejectedValueOnce(Object.assign(new Error(), { name: "NotAllowedError" }));
  await show();
  await click(button("Scan with the camera"));
  await says("Contacts isn't allowed to use the camera.");
  expect(document.body.textContent).not.toContain("Wallet");
  expect(button("Scan again")).toBeTruthy();
  expect(photo("From a photo")).toBeTruthy();
  // A browser or a native bridge can pass back an exception from a different realm.
  getUserMedia.mockRejectedValueOnce({ name: "NotAllowedError" });
  await click(button("Scan again"));
  await says("Contacts isn't allowed to use the camera.");
  expect(getUserMedia).toHaveBeenCalledTimes(2);
  expect(photo("From a photo")).toBeTruthy();
});
it("asks for a photo where there is no live camera", async () => {
  await show();
  expect(photo("Take a photo").getAttribute("capture")).toBe("environment");
  await choose("Take a photo");
  await says("No code was found in that picture.");
});
it("keeps the word Wallet when it is part of the code itself", async () => {
  await show();
  env.read.mockResolvedValue(holds("Collect your Wallet at the desk"));
  await choose();
  await says("“Collect your Wallet at the desk”");
  expect(alertText()).not.toContain("Collect your Contacts");
  expect(env.replace).not.toHaveBeenCalled();
});
it("says what went wrong, and lets the person try again", async () => {
  const previous = handScanned(session, { data: { name: "Unrelated" } });
  await show();
  await choose();
  await says("No code was found in that picture.");
  env.read.mockResolvedValue({ state: "inexact" });
  await choose();
  await says("Contacts can't read what this code holds.");
  env.read.mockResolvedValue(holds("https://shop.example/menu"));
  await choose();
  await says("This code holds a web address, not a person: shop.example.");
  env.read.mockRejectedValue(new Error("offline"));
  await choose();
  await says("The code reader didn't load.");
  env.open.mockRejectedValue(new Error("no picture"));
  await choose();
  await says("This picture couldn't be opened.");
  expect(alertText()).toBe("This picture couldn't be opened. Try a JPEG or PNG.");
  expect(env.replace).not.toHaveBeenCalled();
  expect(scanned(session, scanId())).toBeUndefined();
  expect(scanned(session, previous)?.data.name).toBe("Unrelated");
});
it("does not show possible matches after the scanning account signs out", async () => {
  env.book = ready({ name: "Ada Fern", emails: ["mailto:ada@example.org"] });
  const read = Promise.withResolvers<Found>();
  env.read.mockReturnValueOnce(read.promise);
  await show();
  await choose();
  await says("Looking for a code…");
  await vi.waitFor(() => expect(env.read).toHaveBeenCalledOnce());
  env.active.mockReturnValue(false);
  await act(() => read.resolve(holds("mailto:ada@example.org")));
  expect(document.querySelector(".con-scan-known")).toBeNull();
  expect(env.replace).not.toHaveBeenCalled();
});
it("takes nothing from a photo once the page was left", async () => {
  const previous = handScanned(session, { data: { name: "Unrelated" } });
  await show();
  let finish = (_: Found) => {};
  env.read.mockReturnValue(
    new Promise<Found>((resolve) => {
      finish = resolve;
    }),
  );
  await choose();
  await says("Looking for a code…");
  expect(photo("From a photo").disabled).toBe(true);
  await view.render(null);
  await act(async () => finish(holds("mailto:ada@example.org")));
  expect(scanned(session, scanId())).toBeUndefined();
  expect(scanned(session, previous)?.data.name).toBe("Unrelated");
  expect(env.replace).not.toHaveBeenCalled();
});
it("shows who it may be already, and adds them anyway when asked", async () => {
  env.book = ready(
    { name: "Ada Fern", emails: ["mailto:ada@example.org"] },
    { name: "Ben" },
    { name: "", emails: ["mailto:ada@example.org"] },
  );
  await show();
  env.read.mockResolvedValue(holds("mailto:ada@example.org"));
  await choose();
  await says("You may already have this person");
  const links = [...document.querySelectorAll(".con-scan-known a")];
  expect(links.map((link) => link.textContent)).toEqual(["Ada Fern", "Unnamed contact"]);
  expect(links[0]?.getAttribute("href")).toMatch(/^\/contacts\/c\/.+/);
  expect(env.replace).not.toHaveBeenCalled();
  await click(button("Scan another code"));
  await choose();
  await says("You may already have this person");
  await click(button("Add anyway"));
  expect(env.replace).toHaveBeenCalledWith(expect.stringMatching(scanUrl));
  expect(scanned(session, scanId())?.data.emails).toEqual(["mailto:ada@example.org"]);
});
it("names a few of many people with the same details", async () => {
  env.book = ready(
    ...Array.from({ length: 7 }, (_, index) => ({
      name: `Ada ${index}`,
      emails: ["mailto:ada@example.org"],
    })),
  );
  await show();
  env.read.mockResolvedValue(holds("mailto:ada@example.org"));
  await choose();
  await says("And 2 others.");
  expect(document.querySelectorAll(".con-scan-known a")).toHaveLength(5);
});
it("waits for the address book before it says who is new", async () => {
  env.book = { status: "loading", bookUrl: "", data: { people: [] } };
  await show();
  env.read.mockResolvedValue(holds("https://ada.example/card#me"));
  await choose();
  await says("Checking your contacts…");
  expect(env.replace).not.toHaveBeenCalled();
  env.book = ready({ name: "Ada", webId: "https://ada.example/card#me" });
  await view.render(<ContactScan />);
  await says("You may already have this person");
});
it("uses the same region to read a code and find a local number with an extension", async () => {
  const language = vi.spyOn(navigator, "language", "get").mockReturnValue("en-GB");
  try {
    env.book = ready({ name: "Ada", phones: ["tel:02079460958;ext=12"] });
    await show();
    env.read.mockResolvedValue(holds("tel:+442079460958;ext=12"));
    await choose();
    await says("You may already have this person");
    expect(document.querySelector(".con-scan-known a")?.textContent).toBe("Ada");
    expect(env.replace).not.toHaveBeenCalled();
  } finally {
    language.mockRestore();
  }
});
it("says so when the code holds more people than the first", async () => {
  const card = (name: string) => `BEGIN:VCARD\r\nVERSION:3.0\r\nFN:${name}\r\nEND:VCARD\r\n`;
  await show();
  env.read.mockResolvedValue(holds(card("Ada") + card("Ben") + card("Cy")));
  await choose();
  await handedOver();
  expect(scanned(session, scanId())?.data.name).toBe("Ada");
  expect(toast).toHaveBeenCalledWith("Only the first person was read", {
    description: "The code holds 2 other people too.",
  });
});
