// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
import type { JournalEntry } from "@jeswr/solid-journal";
import { act, useSyncExternalStore } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { JournalPage } from "../../src/apps/journal/components/journal-page";
import { createJournalDrafts } from "../../src/apps/journal/lib/drafts";
import type { useJournal } from "../../src/apps/journal/state/journal-context";

vi.mock("../../src/apps/journal/state/journal-context", () => ({
  useJournal: () => state,
  useDrafts: () => useSyncExternalStore(state.drafts.subscribe, state.drafts.getSnapshot),
}));
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams() }));
vi.mock("@/shell/app-frame", () => ({
  AppFrame: ({ children, sidebar }: { children: React.ReactNode; sidebar: React.ReactNode }) => (
    <div>
      <aside>{sidebar}</aside>
      <main>{children}</main>
    </div>
  ),
  AppHeading: ({ children }: { children: React.ReactNode }) => <h1>{children}</h1>,
}));
vi.mock("@/shell/sync/connection-state", () => ({ useConnectionState: () => "online" }));
const entry: JournalEntry = {
  url: "https://pod.example/journal/one.ttl",
  etag: '"1"',
  title: "A good day",
  text: "[My notes](https://example.org/notes)",
  created: new Date("2026-11-11T12:00:00Z"),
};
const account = { webId: "https://pod.example/#me", storageUrl: "https://pod.example/" };
let state: ReturnType<typeof useJournal>;
let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  localStorage.clear();
  history.replaceState(null, "", "/journal");
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  state = {
    entries: [entry],
    loading: false,
    error: false,
    saving: 0,
    failed: [],
    skipped: 0,
    needsPrivacy: false,
    privacyMessage: null,
    controller: {
      makePrivate: vi.fn(),
      discardFailed: vi.fn(),
      retryFailed: vi.fn(),
      remove: vi.fn(),
      save: vi.fn(),
      overwriteFailed: vi.fn(),
    },
    store: { photo: vi.fn(() => new Promise(() => {})) },
    drafts: createJournalDrafts(() => localStorage, account),
  } as unknown as ReturnType<typeof useJournal>;
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});
async function render() {
  await act(async () => root.render(<JournalPage />));
}
function button(name: string) {
  const value = [...document.querySelectorAll("button")].find(
    (node) => (node.getAttribute("aria-label") ?? node.textContent) === name,
  );
  if (!value) throw new Error(`Button missing: ${name}`);
  return value;
}
async function click(name: string) {
  await act(async () => button(name).click());
}
async function type(field: HTMLTextAreaElement | HTMLInputElement | null, value: string) {
  if (!field) throw new Error("Missing field");
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")?.set?.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const words = () => document.querySelector("textarea");
const remount = async () => {
  await act(async () => root.unmount());
  root = createRoot(host);
  await render();
};
it("explains privacy repair on the page error state and requires confirmation", async () => {
  state = { ...state, error: true, entries: [], needsPrivacy: true };
  await render();
  expect(host.textContent).toContain(
    "removes other people's access to the journal folder and its inherited entries",
  );
  await click("Make my journal private");
  expect(state.controller.makePrivate).not.toHaveBeenCalled();
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain(
    "removes other people's access",
  );
  await click("Cancel");
  expect(state.controller.makePrivate).not.toHaveBeenCalled();
  await click("Make my journal private");
  await click("Make private");
  expect(state.controller.makePrivate).toHaveBeenCalledOnce();
});
it("shows the actionable partial-scope explanation", async () => {
  state = {
    ...state,
    error: true,
    entries: [],
    privacyMessage:
      "The journal folder and its entries have different permissions. Review both in Drive before making your journal private.",
  };
  await render();
  expect(host.textContent).toContain("Review both in Drive");
});
it("offers Discard for a non-conflict failure and protects its rendered links", async () => {
  state.failed = [{ id: 7, key: entry.url, data: entry, existing: entry, conflict: false }];
  await render();
  const link = host.querySelector('a[href="https://example.org/notes"]');
  expect(link?.getAttribute("target")).toBe("_blank");
  expect(link?.getAttribute("rel")).toBe("noopener noreferrer");
  await click("Discard mine");
  expect(state.controller.discardFailed).toHaveBeenCalledExactlyOnceWith(7);
});
it.each([
  "saved",
  "saving",
  "failed",
] as const)("protects reader links with %s edits", async (status) => {
  state.saving = status === "saving" ? 1 : 0;
  if (status === "failed")
    state.failed = [{ id: 7, key: entry.url, data: entry, existing: entry, conflict: true }];
  await render();
  await click("A good day");
  const link = document.querySelector('[role="dialog"] a[href="https://example.org/notes"]');
  expect(link?.getAttribute("target")).toBe(status === "saved" ? "_self" : "_blank");
  expect(link?.getAttribute("rel")).toBe(status === "saved" ? null : "noopener noreferrer");
});
it("protects editor preview links and the retained draft after closing the editor", async () => {
  await render();
  await click("New entry");
  const textarea = document.querySelector("textarea");
  if (!textarea) throw new Error("Missing editor");
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set?.call(
      textarea,
      entry.text,
    );
    textarea.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await click("Preview");
  const link = document.querySelector('[aria-label="Markdown preview"] a');
  expect(link?.getAttribute("target")).toBe("_blank");
  expect(link?.getAttribute("rel")).toBe("noopener noreferrer");
  await click("Close");
  await click("A good day");
  expect(document.querySelector('[role="dialog"] a')?.getAttribute("target")).toBe("_blank");
});

it("confirms deletion against the version shown when the user chose to delete", async () => {
  await render();
  await click("A good day");
  await click("Delete entry");
  state.entries = [{ ...entry, etag: '"2"', text: "An edit from another tab" }];
  await render();
  await click("Delete permanently");
  expect(state.controller.remove).toHaveBeenCalledExactlyOnceWith(entry);
});

it("keeps new draft text and photos while saving an edit to another entry", async () => {
  await render();
  await click("New entry");
  const textarea = document.querySelector("textarea");
  const input = document.querySelector('input[type="file"]');
  if (!textarea || !input) throw new Error("Missing editor fields");
  const text = "A separate draft";
  const photo = new File(["photo"], "draft.png", { type: "image/png" });
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set?.call(
      textarea,
      text,
    );
    textarea.dispatchEvent(new Event("input", { bubbles: true }));
    Object.defineProperty(input, "files", { value: [photo] });
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await click("Close");
  await click("A good day");
  await click("Edit entry");
  expect(document.querySelector("textarea")?.value).toBe(entry.text);
  await click("Save entry");
  await click("New entry");
  expect(document.querySelector("textarea")?.value).toBe(text);
  await click("Save entry");
  expect(state.controller.save).toHaveBeenLastCalledWith(
    expect.objectContaining({ text }),
    undefined,
    [photo],
    expect.any(Function),
  );
});

it("offers a fresh save for a conflicted new draft and shows registration refusals", async () => {
  state.failed = [{ id: 7, key: "draft:one", data: entry, conflict: true }];
  state.store = { ...state.store, registrationWarning: "Review Type Index permissions in Drive." };
  await render();
  expect(host.textContent).toContain("Review Type Index permissions in Drive.");
  expect(host.textContent).toContain("The space reserved for this draft changed");
  await click("Save as new entry");
  expect(state.controller.overwriteFailed).toHaveBeenCalledExactlyOnceWith(7);
});

it("keeps typed words through a reload and only forgets them once the pod has the entry", async () => {
  await render();
  await click("New entry");
  expect(document.activeElement).toBe(words());
  await type(words(), "Words that must not be lost");
  expect(document.body.textContent).toContain("Draft kept in this browser");
  // The page goes away with no chance to run anything.
  await remount();
  expect(host.textContent).toContain("Words that must not be lost");
  await click("Continue writing");
  expect(words()?.value).toBe("Words that must not be lost");
  await click("Save entry");
  expect(host.querySelector(".jn-draft")).toBeNull();
  expect(localStorage).toHaveLength(1);
  const settled = vi.mocked(state.controller.save).mock.lastCall?.[3];
  await act(async () => settled?.());
  expect(localStorage).toHaveLength(0);
});

it("asks before discarding a draft, and forgets one whose words were all deleted", async () => {
  await render();
  await click("New entry");
  await type(words(), "Not this");
  await click("Close");
  await click("Discard");
  await click("Keep draft");
  expect(localStorage).toHaveLength(1);
  await click("Discard");
  await click("Discard for good");
  expect(localStorage).toHaveLength(0);
  await click("New entry");
  expect(words()?.value).toBe("");
  await type(words(), "a");
  await type(words(), "");
  expect(localStorage).toHaveLength(0);
});

it("resumes unsaved changes to an entry against the version they began from", async () => {
  await render();
  await click("A good day");
  await click("Edit entry");
  await type(words(), "My edit");
  state.entries = [{ ...entry, etag: '"2"', text: "Changed on the phone" }];
  await remount();
  expect(host.textContent).toContain("Unsaved changes to “A good day”");
  await click("Continue writing");
  expect(words()?.value).toBe("My edit");
  await click("Save entry");
  expect(state.controller.save).toHaveBeenLastCalledWith(
    expect.objectContaining({ text: "My edit", created: entry.created }),
    expect.objectContaining({ url: entry.url, etag: '"1"' }),
    [],
    expect.any(Function),
  );
});

it("drops the draft of an entry that reached the pod just before the page closed", async () => {
  await render();
  await click("New entry");
  await type(words(), "Saved after all");
  const [draft] = state.drafts.getSnapshot();
  state.entries = [
    {
      url: "https://pod.example/journal/two.ttl",
      etag: '"1"',
      text: "Saved after all",
      created: new Date(draft?.created as string),
    },
  ];
  await remount();
  expect(localStorage).toHaveLength(0);
});

it("saves with Ctrl+Enter, including a tag still being typed", async () => {
  await render();
  await click("New entry");
  await type(words(), "Quick note");
  const tag = document.querySelector<HTMLInputElement>(".suite-tag-query");
  await act(async () => tag?.focus());
  await type(tag, "garden");
  await act(async () => {
    tag?.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Enter",
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
      }),
    );
  });
  expect(state.controller.save).toHaveBeenLastCalledWith(
    expect.objectContaining({ text: "Quick note", tags: ["garden"] }),
    undefined,
    [],
    expect.any(Function),
  );
});

it("filters by mood and tag together and highlights a search", async () => {
  state.entries = [
    { ...entry, mood: "good", tags: ["garden"] },
    { ...entry, url: `${entry.url}2`, title: "Rain", text: "It rained", mood: "good", tags: [] },
    { ...entry, url: `${entry.url}3`, title: "Lost keys", mood: "bad", tags: ["garden"] },
  ];
  await render();
  const titles = () => [...host.querySelectorAll(".jn-entry h3")].map((node) => node.textContent);
  await click("Show good days");
  expect(titles()).toEqual(["A good day", "Rain"]);
  await click("#garden");
  expect(titles()).toEqual(["A good day"]);
  await click("Clear filter: Good");
  expect(titles()).toEqual(["A good day", "Lost keys"]);
  await click("Clear filter: #garden");
  await type(host.querySelector('[aria-label="Search your journal"]'), "rain");
  expect(titles()).toEqual(["Rain"]);
  expect(host.querySelector(".jn-excerpt mark")?.textContent).toBe("rain");
});

it("turns to the earlier and later entry while reading", async () => {
  state.entries = [
    entry,
    { ...entry, url: `${entry.url}2`, title: "The day before", created: new Date("2026-11-10") },
  ];
  await render();
  await click("A good day");
  const title = () => document.querySelector(".jn-reader-title")?.textContent;
  await act(async () => {
    document
      .querySelector(".jn-reader")
      ?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
  });
  expect(title()).toBe("The day before");
  await click("LaterA good day");
  expect(title()).toBe("A good day");
});

it("offers to write about an empty day chosen in the calendar", async () => {
  await render();
  await click("Previous month");
  const day = [...host.querySelectorAll<HTMLElement>(".jn-calendar-day")].find((node) =>
    node.getAttribute("aria-label")?.endsWith(": 0 entries"),
  );
  await act(async () => day?.click());
  expect(host.textContent).toContain("Nothing written on");
  await click("Write about this day");
  expect(document.querySelector(".jn-when")?.textContent).toContain("12:00");
});
