// AUTHORED-BY Claude Opus 5.6
// A book of thousands is counted and searched once per change, not again on every render.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, click, h, mount } from "./drive-ui-dom";

const BOOK = "https://pod.example/contacts/book.ttl";
const env = vi.hoisted(() => ({
  state: {} as Record<string, unknown>,
  stars: new Set<string>(),
  usage: new Map(),
  createLabel: vi.fn(async (name: string) => name),
  renameLabel: vi.fn(async () => {}),
}));
vi.mock("next/navigation", () => ({
  usePathname: () => "/contacts",
  useRouter: () => ({ push: vi.fn() }),
  useSearchParams: () => new URLSearchParams("q=person"),
}));
vi.mock("next/link", () => ({ default: "a" }));
vi.mock("../src/apps/contacts/state/contacts-context", () => ({
  useAddressBook: () => env.state,
  useContacts: () => env.state,
  useGroups: () => (env.state.data as { groups: unknown }).groups,
  useStarred: () => ({ stars: env.stars, toggle: vi.fn() }),
  useDuplicates: () => ({ groups: [] }),
  useContactMutations: () => ({ createLabel: env.createLabel, renameLabel: env.renameLabel }),
}));
vi.mock("../src/apps/contacts/state/use-usage", () => ({ useUsage: () => ({ usage: env.usage }) }));
vi.mock("../src/apps/contacts/lib/list", async (original) => {
  const list = await original<typeof import("../src/apps/contacts/lib/list")>();
  return { ...list, searchContacts: vi.fn(list.searchContacts) };
});

import { ContactsList } from "../src/apps/contacts/components/contacts-list";
import { ContactsSidebar } from "../src/apps/contacts/components/contacts-sidebar";
import { searchContacts } from "../src/apps/contacts/lib/list";

const url = (index: number) => `https://pod.example/contacts/people/${index}.ttl`;
let scans = 0;

beforeEach(() => {
  scans = 0;
  vi.stubGlobal("matchMedia", window.matchMedia);
  vi.clearAllMocks();
  const people = Array.from({ length: 300 }, (_, i) => ({
    url: url(i),
    data: { name: `Person ${i}` },
  }));
  const group = (name: string, members: string[]) => {
    const includes = members.includes.bind(members);
    members.includes = (member) => {
      scans++;
      return includes(member);
    };
    return { url: `https://pod.example/contacts/groups/${name}.ttl`, data: { name, members } };
  };
  env.stars = new Set([`${url(1)}#this`, `${url(999)}#this`]);
  env.state = {
    status: "ready",
    book: { url: BOOK },
    bookUrl: BOOK,
    data: {
      people,
      groups: [
        // A member that is no longer in the book is not counted.
        group("Family", [...people.slice(0, 60).map((p) => `${p.url}#this`), `${url(999)}#this`]),
        group("Empty", []),
      ],
      trash: [],
      incomplete: false,
    },
    contacts: people.map((p) => ({ id: `${p.url}#this`, displayName: p.data.name })),
    labels: () => [],
  };
});

describe("a large address book", () => {
  it("counts each view without looking through a label once per contact", async () => {
    const { host } = await mount(h(ContactsSidebar));
    const link = (name: string) =>
      [...host.querySelectorAll("a")].find((a) => a.textContent?.startsWith(name))?.textContent;
    expect(link("All contacts")).toBe("All contacts300");
    expect(link("Starred")).toBe("Starred1");
    expect(link("Family")).toBe("Family60");
    expect(link("Empty")).toBe("Empty");
    expect(scans).toBe(0);
  });

  it("does not search again when only the selection changes", async () => {
    const { host } = await mount(
      h(ContactsList, { path: "/contacts", query: "person", onOpen: vi.fn() }),
    );
    expect(searchContacts).toHaveBeenCalledOnce();
    // On a phone the floating New contact button would cover a row's star while selecting.
    expect(host.querySelector(".con-new-contact")).not.toBeNull();
    const select = [...host.querySelectorAll("button")].find((b) => b.textContent === "Select");
    await click(select as Element);
    expect(host.querySelector('.con-selection[role="group"]')).not.toBeNull();
    expect(host.querySelector(".con-new-contact")).toBeNull();
    expect(searchContacts).toHaveBeenCalledOnce();
  });

  it("refuses a second label with the same name, and says so", async () => {
    const { host } = await mount(h(ContactsSidebar));
    await click(host.querySelector(".con-label-heading button") as Element);
    const dialog = () => document.querySelector('[role="dialog"]');
    const field = dialog()?.querySelector("input") as HTMLInputElement;
    const save = async (name: string) => {
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(
          field,
          name,
        );
        field.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await act(async () => {
        field.form?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      });
    };
    await save(" family ");
    expect(dialog()?.querySelector('[role="alert"]')?.textContent).toBe(
      "You already have a label called Family.",
    );
    expect(env.createLabel).not.toHaveBeenCalled();
    await save("Walkers");
    expect(env.createLabel).toHaveBeenCalledWith("Walkers");
    expect(dialog()).toBeNull();
  });
});
