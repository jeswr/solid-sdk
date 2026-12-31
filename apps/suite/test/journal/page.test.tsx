// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex GPT-6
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
import { JournalController } from "../../src/apps/journal/state/journal-controller";
import { WebKeyboard } from "../../src/shell/phone/keyboard";

vi.mock("../../src/apps/journal/state/journal-context", () => ({
  useJournal: () => state,
  useDeleted: () => useSyncExternalStore(state.bin.subscribe, state.bin.getSnapshot),
  useDrafts: () => useSyncExternalStore(state.drafts.subscribe, state.drafts.getSnapshot),
}));
const asked = vi.hoisted(() => ({ search: "", replace: vi.fn() }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/journal",
  useRouter: () => ({ replace: asked.replace }),
  useSearchParams: () => new URLSearchParams(asked.search),
}));
vi.mock("@/shell/app-frame", () => ({
  AppFrame: ({ children, sidebar, search }: FrameProps) => (
    <div>
      <button type="button" onClick={() => search.onSubmit(searched)}>
        Search from the header
      </button>
      <aside>{sidebar}</aside>
      <main>{children}</main>
    </div>
  ),
  AppHeading: ({ children }: { children: React.ReactNode }) => <h1>{children}</h1>,
}));
vi.mock("@/shell/sync/connection-state", () => ({ useConnectionState: () => "online" }));
const toast = vi.hoisted(() =>
  Object.assign(vi.fn(), { dismiss: vi.fn(), error: vi.fn(), warning: vi.fn() }),
);
const saveBlob = vi.hoisted(() => vi.fn<() => Promise<boolean>>());
vi.mock("../../src/lib/native/save-file", () => ({ saveBlob }));
vi.mock("@jeswr/suite-ui", async (original) => ({
  ...(await original<typeof import("@jeswr/suite-ui")>()),
  toast,
}));
interface FrameProps {
  children: React.ReactNode;
  sidebar: React.ReactNode;
  search: { onSubmit: (words: string) => void };
}
let searched = "";
const entry: JournalEntry = {
  url: "https://pod.example/journal/one.ttl",
  etag: '"1"',
  title: "A good day",
  text: "[My notes](https://example.org/notes)",
  created: new Date("2026-11-11T12:00:00Z"),
};
const account = { webId: "https://pod.example/#me", storageUrl: "https://pod.example/" };
const undo = vi.fn();
let state: ReturnType<typeof useJournal>;
let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.clearAllMocks();
  saveBlob.mockResolvedValue(true);
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  asked.search = "";
  localStorage.clear();
  history.replaceState(null, "", "/journal");
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  state = {
    active: () => true,
    entries: [entry],
    loading: false,
    error: false,
    saving: 0,
    removing: 0,
    failed: [],
    skipped: 0,
    needsPrivacy: false,
    privacyMessage: null,
    controller: {
      makePrivate: vi.fn(),
      discardFailed: vi.fn(),
      retryFailed: vi.fn(),
      removeWithUndo: vi.fn(() => undo),
      takeBack: vi.fn(),
      saveFailedAsNew: vi.fn(),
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
  vi.unstubAllGlobals();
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
  await act(async () => {
    button(name).click();
    // The sidebar closes its drawer before it acts.
    await new Promise((resolve) => requestAnimationFrame(resolve));
  });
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
it("keeps all photo addresses available for checking in Drive without reading them aloud", async () => {
  const urls = [uploaded, "https://pod.example/journal/two.png"];
  state.unverifiedPhotos = urls;
  state.controller.dismissPhotoWarnings = vi.fn();
  await render();
  const warning = host.querySelector('[aria-label="Photos to check"]');
  expect(warning?.querySelector('[role="alert"]')?.textContent).toContain(
    "Other people may be able to see them",
  );
  expect(warning?.querySelector('[role="alert"]')?.textContent).not.toContain("https://");
  expect(warning?.textContent).toContain("The file may have changed");
  expect(warning?.textContent).not.toContain(uploaded);
  await click("Show photo addresses");
  expect(
    [...host.querySelectorAll('[aria-label="Photos to check"] li')].map((node) => node.textContent),
  ).toEqual(urls);
  await click("Dismiss photo warning");
  expect(state.controller.dismissPhotoWarnings).toHaveBeenCalledExactlyOnceWith(urls);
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

it("deletes at once with Undo", async () => {
  await render();
  await click("A good day");
  await click("Delete");
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(state.controller.removeWithUndo).toHaveBeenCalledExactlyOnceWith(
    entry,
    expect.any(Function),
    expect.any(Function),
  );
  expect(toast).toHaveBeenLastCalledWith("Deleted 'A good day'", expect.anything());
  expect(toast.mock.lastCall?.[1].description).toContain("deletion is permanent");
  expect(toast.mock.lastCall?.[1].description).not.toContain("30 days");
  toast.mock.lastCall?.[1].action.onClick();
  expect(undo).toHaveBeenCalledOnce();
  vi.mocked(state.controller.removeWithUndo).mock.lastCall?.[1]();
  expect(toast.dismiss).toHaveBeenCalledOnce();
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
    expect.objectContaining({ exact: false }),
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
    // This page may have saved a newer version itself: the pod must still refuse this one.
    expect.objectContaining({ exact: true }),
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

it("cleans up only the draft the pod took, even before the next storage event", async () => {
  await render();
  await click("New entry");
  await type(words(), "Saved just before closing");
  const [draft] = state.drafts.getSnapshot();
  if (!draft) throw new Error("Missing draft");
  const changed = { ...draft, text: "My new paragraph" };
  createJournalDrafts(() => localStorage, account).put(changed);
  state.entries = [{ ...entry, title: "", text: draft.text, created: new Date(draft.created) }];
  await remount();
  expect(state.drafts.stored(draft.id)).toEqual(changed);
  expect(host.textContent).toContain("My new paragraph");
});

it("does not settle away a same-millisecond edit in another tab", async () => {
  await render();
  await click("New entry");
  await type(words(), "Original words");
  const [draft] = state.drafts.getSnapshot();
  if (!draft) throw new Error("Missing draft");
  await click("Save entry");
  const changed = { ...draft, text: "Newer words" };
  createJournalDrafts(() => localStorage, account).put(changed);
  const settled = vi.mocked(state.controller.save).mock.lastCall?.[3];
  await act(async () => settled?.());
  expect(state.drafts.stored(draft.id)).toEqual(changed);
  expect(host.textContent).toContain("Newer words");
});

it("does not claim a partial draft is safe when the last words and the pod save both failed", async () => {
  const device = vi.spyOn(Storage.prototype, "setItem");
  try {
    await render();
    await click("New entry");
    await type(words(), "The start");
    device.mockImplementation(() => {
      throw new Error("Full");
    });
    await type(words(), "The start and the end");
    await click("Save entry");
    const [data, , , settled, options] = vi.mocked(state.controller.save).mock.lastCall ?? [];
    if (!data || !options) throw new Error("Missing save");
    state.failed = [{ id: 3, key: "draft:x", data, conflict: false, settled, ...options }];
    await render();
    expect(warnsOnLeaving()).toBe(true);
    expect(host.textContent).toContain("This browser can't store your words");
    await click("Edit");
    expect(words()?.value).toBe("The start and the end");
    expect(document.body.textContent).toContain("This browser can't keep a draft");
  } finally {
    device.mockRestore();
  }
});

it("keeps the draft and its photo after a refused discard", async () => {
  await render();
  await click("New entry");
  await type(words(), "Not discarded");
  await attach(photo("kept.png"));
  await click("Close");
  const device = vi.spyOn(Storage.prototype, "removeItem").mockImplementation(() => {});
  try {
    await click("Discard");
    await click("Discard for good");
    expect(toast.error).toHaveBeenCalledWith(expect.stringContaining("couldn't discard"));
    await click("Continue writing");
    expect(words()?.value).toBe("Not discarded");
    expect(document.querySelector('[aria-label="Remove kept.png"]')).not.toBeNull();
  } finally {
    device.mockRestore();
  }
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
    expect.objectContaining({ exact: false }),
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
  // One search box, the header's, and its words stay out of the address.
  expect(host.querySelector("input[type=search]")).toBeNull();
  searched = "rain";
  await click("Search from the header");
  expect(location.search).toBe("");
  expect(titles()).toEqual(["Rain"]);
  expect(host.querySelector(".jn-excerpt mark")?.textContent).toBe("rain");
  await click("Clear filter: “rain”");
  expect(titles()).toHaveLength(3);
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

it("saves an entry of only a photo", async () => {
  await render();
  await click("New entry");
  await click("Save entry");
  expect(document.querySelector(".jn-error")?.textContent).toContain("a photo or a mood");
  const photo = new File(["photo"], "only.png", { type: "image/png" });
  const film = new File(["film"], "waves.mov", { type: "video/quicktime" });
  const input = document.querySelector('input[type="file"]') as HTMLInputElement;
  await act(async () => {
    Object.defineProperty(input, "files", { value: [film, photo] });
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
  // One that can't be kept is named, and doesn't hold up the others.
  expect(document.querySelector(".jn-error")?.textContent).toContain(
    "“waves.mov” couldn't be added.",
  );
  await click("Save entry");
  expect(state.controller.save).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ text: "" }),
    undefined,
    [photo],
    expect.any(Function),
    expect.anything(),
  );
  expect(document.querySelector(".jn-editor")).toBeNull();
});

it("goes on in the writing box after suggesting something to write about", async () => {
  await render();
  await click("New entry");
  await click("Suggest something to write about");
  expect(document.querySelector('.jn-prompt [role="status"]')?.textContent).toBeTruthy();
  expect(document.activeElement).toBe(words());
});

it("shows one photo at a time over the whole screen, and goes back to the one last seen", async () => {
  const images = ["a", "b", "c"].map((name) => `https://pod.example/journal/${name}.jpg`);
  const photo = vi.fn(async (_url: string) => new Blob(["x"], { type: "image/jpeg" }));
  Object.assign(state, { photo });
  state.entries = [
    { ...entry, images },
    { ...entry, url: `${entry.url}2`, title: "The day before", created: new Date("2026-11-10") },
  ];
  await render();
  await click("A good day");
  await click("Open photo 1");
  const title = () => document.querySelector(".jn-viewer-title")?.textContent;
  const viewer = () => document.querySelector(".jn-viewer") as HTMLElement;
  expect(title()).toBe("Photo 1 of 3");
  expect(button("Previous photo").getAttribute("aria-disabled")).toBe("true");
  // The next one is read before it is asked for.
  expect(photo).toHaveBeenCalledWith(images[1]);
  const key = (name: string) =>
    act(async () => {
      viewer().dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true }));
    });
  await key("ArrowRight");
  expect(title()).toBe("Photo 2 of 3");
  await key("ArrowLeft");
  await key("ArrowLeft");
  // The entry behind it has not been turned as well.
  expect(title()).toBe("Photo 1 of 3");
  expect(document.querySelector(".jn-reader-title")?.textContent).toBe("A good day");
  const swipe = (from: [number, number], to: [number, number], fingers = 1) =>
    act(async () => {
      const touch = ([clientX, clientY]: [number, number]) => ({ clientX, clientY });
      for (const [type, touches, changedTouches] of [
        ["touchstart", Array.from({ length: fingers }, () => touch(from)), [touch(from)]],
        ["touchend", [], [touch(to)]],
      ] as const)
        viewer().dispatchEvent(
          Object.assign(new Event(type, { bubbles: true }), { touches, changedTouches }),
        );
    });
  await swipe([300, 400], [100, 420]);
  expect(title()).toBe("Photo 2 of 3");
  await swipe([300, 400], [280, 400]);
  await swipe([300, 100], [230, 400]);
  await swipe([300, 400], [100, 400], 2);
  expect(title()).toBe("Photo 2 of 3");
  await swipe([100, 400], [300, 400]);
  expect(title()).toBe("Photo 1 of 3");
  await click("Next photo");
  expect(location.search).toContain("photo=2");
  history.replaceState(null, "", "/journal");
  await act(async () => dispatchEvent(new PopStateEvent("popstate")));
  expect(viewer()).toBeNull();
});

it("says so when a day in a row was written, where a phone shows it too", async () => {
  const day = (ago: number): JournalEntry => ({
    ...entry,
    url: `${entry.url}${ago}`,
    created: new Date(Date.now() - ago * 86_400_000),
  });
  state.entries = [day(0), day(1), day(2)];
  await render();
  expect(document.querySelector(".jn-header")?.textContent).toContain("3 days in a row");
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

const photo = (name: string) => new File(["photo"], name, { type: "image/png" });
async function attach(...chosen: File[]) {
  const input = [...document.querySelectorAll('[role="dialog"] input[type="file"]')].at(-1);
  if (!input) throw new Error("Missing photo field");
  await act(async () => {
    Object.defineProperty(input, "files", { value: chosen, configurable: true });
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
}
const warnsOnLeaving = () => {
  const leave = new Event("beforeunload", { cancelable: true });
  dispatchEvent(leave);
  return leave.defaultPrevented;
};
const uploaded = "https://pod.example/journal/one.png";

it("keeps both photos when a phone supplies the same name, size and time", async () => {
  const options = { type: "image/png", lastModified: 1234 };
  const sea = new File(["sea"], "image.png", options);
  const sky = new File(["sky"], "image.png", options);
  await render();
  await click("New entry");
  await attach(sea, sky);
  expect(document.querySelectorAll(".jn-attachments li")).toHaveLength(2);
  await click("Save entry");
  const chosen = vi.mocked(state.controller.save).mock.calls[0]?.[2];
  expect(chosen?.[0]).toBe(sea);
  expect(chosen?.[1]).toBe(sky);
});

function savingPhotos() {
  const attach = vi.fn(async () => uploaded);
  const save = vi.fn(async () => entry).mockRejectedValueOnce({ status: 403 });
  state.photo = () => new Promise(() => {});
  state.store = { ...state.store, list: async () => [entry], attach, save };
  state.controller = new JournalController(state.store, vi.fn());
  const settled = async () => {
    await act(async () => state.controller.settled());
    state = { ...state, ...state.controller.getSnapshot() };
    await render();
  };
  return { attach, save, settled };
}

it.each([
  "",
  "The last train",
])("finds the uploaded photo after a refused entry save and a cold reload (%s)", async (text) => {
  const pending = savingPhotos();
  await render();
  await click("New entry");
  if (text) await type(words(), text);
  await attach(photo("one.png"));
  await click("Save entry");
  await pending.settled();
  expect(host.textContent).toContain("You don't have access.");
  expect(warnsOnLeaving()).toBe(false);
  state = { ...state, drafts: createJournalDrafts(() => localStorage, account), failed: [] };
  await remount();
  expect(state.drafts.getSnapshot()).toMatchObject([{ text, images: [uploaded] }]);
  await click("Continue writing");
  expect(words()?.value).toBe(text);
  expect(button("Remove photo 1")).toBeTruthy();
  await click("Save entry");
  await pending.settled();
  expect(pending.attach).toHaveBeenCalledOnce();
  expect(pending.save).toHaveBeenLastCalledWith(
    expect.objectContaining({ text, images: [uploaded] }),
    undefined,
  );
  expect(localStorage.length).toBe(0);
});

it("keeps each confirmed photo link before the next upload, including on retry", async () => {
  const pending = savingPhotos();
  const second = Promise.withResolvers<string>();
  const two = "https://pod.example/journal/two.png";
  pending.attach
    .mockResolvedValueOnce(uploaded)
    .mockReturnValueOnce(second.promise)
    .mockResolvedValueOnce(two);
  await render();
  await click("A good day");
  await click("Edit entry");
  await attach(photo("one.png"), photo("two.png"));
  await click("Save entry");
  const cold = () => createJournalDrafts(() => localStorage, account).getSnapshot();
  expect(cold()).toMatchObject([
    { text: entry.text, entry: { url: entry.url, etag: entry.etag }, images: [uploaded] },
  ]);
  second.reject({ status: 403 });
  await pending.settled();
  expect(warnsOnLeaving()).toBe(true);
  await click("Retry unsaved changes");
  await pending.settled();
  expect(cold()).toMatchObject([{ images: [uploaded, two] }]);
  expect(warnsOnLeaving()).toBe(false);
  await click("Retry unsaved changes");
  await pending.settled();
  expect(pending.attach).toHaveBeenCalledTimes(3);
  expect(cold()).toEqual([]);
});

it("keeps another tab's newer words separate from the draft with a photo", async () => {
  const pending = savingPhotos();
  const upload = Promise.withResolvers<string>();
  pending.attach.mockReturnValueOnce(upload.promise);
  await render();
  await click("New entry");
  await type(words(), "My picture");
  await attach(photo("one.png"));
  await click("Save entry");
  const other = createJournalDrafts(() => localStorage, account);
  const [sent] = other.getSnapshot();
  if (!sent) throw new Error("Missing draft");
  other.put({ ...sent, text: "Their words" });
  upload.resolve(uploaded);
  await pending.settled();
  other.refresh();
  expect(other.getSnapshot()).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ id: sent.id, text: "Their words", images: [] }),
      expect.objectContaining({ text: "My picture", images: [uploaded] }),
    ]),
  );
  expect(state.drafts.getSnapshot()).toMatchObject([{ text: "Their words" }]);
  await click("Retry unsaved changes");
  await pending.settled();
  other.refresh();
  expect(other.getSnapshot()).toMatchObject([{ text: "Their words" }]);
});

it("warns when storage kept the words but refused the photo link", async () => {
  const pending = savingPhotos();
  await render();
  await click("New entry");
  await type(words(), "At the station");
  await attach(photo("one.png"));
  vi.spyOn(state.drafts, "put").mockReturnValue(false);
  await click("Save entry");
  await pending.settled();
  expect(warnsOnLeaving()).toBe(true);
  expect(host.textContent).toContain("photo links");
  await click("Edit");
  state.failed = [];
  await render();
  expect(words()?.value).toBe("At the station");
  expect(button("Remove photo 1")).toBeTruthy();
  expect(warnsOnLeaving()).toBe(true);
});
/** Another tab of the same browser writes to the same draft. */
const fromAnotherTab = (text: string) =>
  act(async () => {
    const [mine] = state.drafts.getSnapshot();
    if (!mine) throw new Error("Missing draft");
    const other = createJournalDrafts(() => localStorage, account);
    other.put({ ...mine, text, updated: mine.updated + 1000 });
    dispatchEvent(new Event("storage"));
  });

it("continues with what another tab wrote, not with this tab's older words", async () => {
  await render();
  await click("New entry");
  await type(words(), "A");
  await click("Close");
  await fromAnotherTab("A, and two more paragraphs");
  await click("Continue writing");
  expect(words()?.value).toBe("A, and two more paragraphs");
  await type(words(), "A, and two more paragraphs. Done.");
  expect(state.drafts.getSnapshot()).toMatchObject([{ text: "A, and two more paragraphs. Done." }]);
});

it("does not discard a change made in another tab while confirmation is open", async () => {
  await render();
  await click("New entry");
  await type(words(), "The start");
  await click("Close");
  await click("Discard");
  await fromAnotherTab("An edit since I asked");
  await click("Discard for good");
  expect(state.drafts.getSnapshot()).toMatchObject([{ text: "An edit since I asked" }]);
  expect(document.activeElement?.textContent).toBe("Discard");
});

it("keeps both versions if another tab carried on in the same clock tick", async () => {
  await render();
  await click("New entry");
  await type(words(), "Start");
  const [mine] = state.drafts.getSnapshot();
  if (!mine) throw new Error("Missing draft");
  createJournalDrafts(() => localStorage, account).put({ ...mine, text: "Other tab" });
  await type(words(), "This tab");
  expect(
    state.drafts
      .getSnapshot()
      .map(({ text }) => text)
      .sort(),
  ).toEqual(["Other tab", "This tab"]);
});

it("splits a draft that two tabs write at once, so neither overwrites the other", async () => {
  await render();
  await click("New entry");
  await type(words(), "Shared start");
  await fromAnotherTab("Shared start, their end");
  await type(words(), "Shared start, my end");
  expect(document.body.textContent).toContain("now a separate draft");
  await type(words(), "Shared start, my better end");
  expect(state.drafts.getSnapshot().map((draft) => draft.text)).toEqual(
    expect.arrayContaining(["Shared start, their end", "Shared start, my better end"]),
  );
  expect(state.drafts.getSnapshot()).toHaveLength(2);
  await click("Save entry");
  const settled = vi.mocked(state.controller.save).mock.lastCall?.[3];
  await act(async () => settled?.());
  expect(state.drafts.getSnapshot()).toMatchObject([{ text: "Shared start, their end" }]);
});

it("edits the version that failed to save, with its photos, instead of the old entry", async () => {
  await render();
  await click("A good day");
  await click("Edit entry");
  await type(words(), "A long rewrite");
  await click("Save entry");
  const [data, existing, , settled, options] = vi.mocked(state.controller.save).mock.lastCall ?? [];
  if (!data || !existing) throw new Error("Missing save");
  const kept = photo("kept.png");
  state.failed = [
    { id: 7, key: entry.url, data, existing, photos: [kept], settled, conflict: false, ...options },
  ];
  await render();
  expect(host.textContent).toContain("Your words are kept in this browser until you sign out");
  expect(warnsOnLeaving()).toBe(true);
  await click("A good day");
  await click("Edit entry");
  expect(words()?.value).toBe("A long rewrite");
  expect(state.controller.takeBack).toHaveBeenCalledExactlyOnceWith(7);
  state.failed = [];
  await render();
  await type(words(), "A long rewrite, corrected");
  await click("Save entry");
  expect(state.controller.save).toHaveBeenLastCalledWith(
    expect.objectContaining({ text: "A long rewrite, corrected" }),
    entry,
    [kept],
    expect.any(Function),
    expect.objectContaining({ draft: options?.draft }),
  );
});

it("gives failed words a draft of their own when another tab carried on with theirs", async () => {
  await render();
  await click("New entry");
  await type(words(), "Mine");
  await click("Save entry");
  const [data, , , settled, options] = vi.mocked(state.controller.save).mock.lastCall ?? [];
  if (!data || !options?.draft) throw new Error("Missing save");
  const sent = state.drafts.stored(options.draft);
  if (!sent) throw new Error("Missing draft");
  createJournalDrafts(() => localStorage, account).put({
    ...sent,
    text: "Theirs",
    updated: sent.updated + 1000,
  });
  const existing = { ...entry, mood: "good" as const };
  state.failed = [
    {
      id: 7,
      key: "draft:x",
      data: { text: "Mine", created: data.created, mood: "good" },
      existing,
      conflict: false,
      settled,
      ...options,
    },
  ];
  await render();
  await click("Edit");
  state.failed = [];
  await render();
  expect(words()?.value).toBe("Mine");
  await type(words(), "Mine, longer");
  expect(state.drafts.getSnapshot().map((draft) => draft.text)).toEqual(
    expect.arrayContaining(["Theirs", "Mine, longer"]),
  );
  expect(state.drafts.getSnapshot()).toHaveLength(2);
});

it("lets a new entry that failed be written further", async () => {
  state.failed = [{ id: 3, key: "draft:x", data: { ...entry, text: "Refused" }, conflict: false }];
  await render();
  expect(host.textContent).toContain("This browser can't store your words");
  await click("Edit");
  expect(words()?.value).toBe("Refused");
});

it("offers a new entry for words whose entry was deleted elsewhere", async () => {
  const existing = { ...entry, url: `${entry.url}-gone` };
  state.failed = [{ id: 4, key: existing.url, data: entry, existing, conflict: true }];
  await render();
  expect(host.textContent).toContain("This entry was deleted somewhere else");
  expect(host.textContent).not.toContain("Overwrite");
  await click("Save as new entry");
  expect(state.controller.saveFailedAsNew).toHaveBeenCalledExactlyOnceWith(4);
});

it("shows both entries before replacing either and lets me keep both", async () => {
  const mine = { ...entry, title: "Daybreak", text: "My morning", images: [uploaded] };
  const theirs = {
    ...entry,
    text: "Their morning",
    etag: '"2"',
    location: "Bridge",
    tags: ["dawn"],
  };
  state.photo = () => new Promise(() => {});
  state.entries = [theirs];
  state.failed = [{ id: 5, key: entry.url, data: mine, existing: entry, conflict: true }];
  await render();
  expect(host.textContent).not.toContain("Overwrite");
  await click("Review versions");
  const dialog = document.querySelector('[role="dialog"]');
  expect(dialog?.textContent).toContain("My morning");
  expect(dialog?.textContent).toContain("1 photo");
  expect(dialog?.textContent).toContain("Their morning");
  expect(dialog?.textContent).toContain("Bridge");
  expect(dialog?.textContent).toContain("#dawn");
  expect(dialog?.textContent).toContain("can't be undone");
  await click("Keep both");
  expect(state.controller.saveFailedAsNew).toHaveBeenCalledExactlyOnceWith(5);
  expect(state.controller.overwriteFailed).not.toHaveBeenCalled();
});

it.each([
  "save",
  "delete",
])("asks again if the entry changes during a %s review", async (action) => {
  const theirs = { ...entry, text: "First change", etag: '"2"' };
  const latest = { ...entry, text: "Second change", etag: '"3"' };
  state.entries = [theirs];
  state.failed = [
    {
      id: 6,
      key: entry.url,
      data: action === "save" ? entry : null,
      existing: entry,
      conflict: true,
    },
  ];
  await render();
  await click("Review versions");
  const choice = action === "save" ? "Overwrite" : "Delete this version";
  expect(button(choice).disabled).toBe(false);
  if (action === "delete") {
    const warning = document.querySelector('[role="dialog"]')?.textContent;
    expect(warning).toContain("Recently deleted for 30 days");
    expect(warning).toContain("can't be undone");
  }
  state.entries = [latest];
  await render();
  const dialog = document.querySelector('[role="dialog"]');
  expect(dialog?.textContent).toContain("changed again");
  expect(dialog?.textContent).not.toContain("First change");
  expect(dialog?.textContent).not.toContain(choice);
  await click("Check again");
  expect(dialog?.textContent).toContain("Second change");
  await click(choice);
  expect(state.controller.overwriteFailed).toHaveBeenCalledExactlyOnceWith(6, latest);
});

it("keeps new photos of every unfinished entry until the page closes, and warns first", async () => {
  await render();
  await click("New entry");
  await type(words(), "With a photo");
  await attach(photo("one.png"));
  await click("Close");
  // An edit whose only change is a photo is unfinished too.
  await click("A good day");
  await click("Edit entry");
  await attach(photo("two.png"));
  await click("Close");
  expect(host.textContent).toContain("Unsaved changes to “A good day”");
  // Writing about another day must not replace the first editor.
  await click("Previous month");
  const day = [...host.querySelectorAll<HTMLElement>(".jn-calendar-day")].find((node) =>
    node.getAttribute("aria-label")?.endsWith(": 0 entries"),
  );
  await act(async () => day?.click());
  await click("Write about this day");
  await type(words(), "Another day");
  await click("Close");
  expect(warnsOnLeaving()).toBe(true);
  const banner = [...host.querySelectorAll(".jn-draft")].find((node) =>
    node.textContent?.includes("With a photo"),
  );
  expect(banner?.textContent).toContain("New photos are kept until you close this tab");
  await act(async () => banner?.querySelector("button")?.click());
  expect(document.querySelector('[role="dialog"] [aria-label="Remove one.png"]')).not.toBeNull();
  await click("Close");
  await act(async () =>
    host.querySelector<HTMLElement>('button[aria-label^="Clear filter: "]')?.click(),
  );
  await click("A good day");
  await click("Edit entry");
  expect(document.querySelector('[role="dialog"] [aria-label="Remove two.png"]')).not.toBeNull();
});

it("keeps words and warns when the browser cannot store them", async () => {
  state.drafts = createJournalDrafts(() => {
    throw new Error("blocked");
  }, account);
  await render();
  expect(warnsOnLeaving()).toBe(false);
  await click("A good day");
  await click("Edit entry");
  await type(words(), "Only in this page");
  expect(document.body.textContent).toContain("This browser can't keep a draft");
  await click("Close");
  expect(warnsOnLeaving()).toBe(true);
  expect(host.textContent).toContain("Kept only until you close this tab.");
  await click("Continue writing");
  expect(words()?.value).toBe("Only in this page");
  await click("Close");
  await click("Discard");
  await click("Discard for good");
  expect(warnsOnLeaving()).toBe(false);
});

it("keeps an old entry's date while the date field is being typed into", async () => {
  await render();
  await click("A good day");
  await click("Edit entry");
  await act(async () => document.querySelector<HTMLElement>(".jn-when button")?.click());
  await type(document.querySelector('[aria-label="Date and time"]'), "");
  await type(words(), "Same day, new words");
  expect(state.drafts.getSnapshot()).toMatchObject([{ created: entry.created.toISOString() }]);
});

it("warns while a save or deletion would be cut off by closing the page", async () => {
  state.saving = 1;
  await render();
  expect(warnsOnLeaving()).toBe(true);
  state = { ...state, saving: 0, removing: 1 };
  await render();
  expect(warnsOnLeaving()).toBe(true);
  state = { ...state, removing: 0 };
  await render();
  expect(warnsOnLeaving()).toBe(false);
});

it("moves between views by links that say which is open", async () => {
  await render();
  const links = [...host.querySelectorAll<HTMLAnchorElement>('nav[aria-label="Journal views"] a')];
  expect(links.map((node) => node.getAttribute("href"))).toEqual([
    "?",
    "?view=calendar",
    "?view=photos",
    "?view=moods",
    "?view=deleted",
  ]);
  await act(async () => links[1]?.click());
  expect(location.search).toBe("?view=calendar");
  expect(links[1]?.getAttribute("aria-current")).toBe("page");
});

it("starts an entry when the launcher asks for one, once", async () => {
  asked.search = "create=entry";
  try {
    await render();
    await type(words(), "From the launcher");
    expect(asked.replace).toHaveBeenCalledExactlyOnceWith("/journal");
  } finally {
    asked.search = "";
  }
});

it("offers a draft from the storage the account left, and saves nothing by itself", async () => {
  const earlier = createJournalDrafts(() => localStorage, {
    ...account,
    storageUrl: "https://old.example/",
  });
  const old = { title: "", tags: [], location: "", weather: "", updated: 1 };
  const created = "2026-11-10T12:00:00.000Z";
  earlier.put({
    ...old,
    id: "a",
    created,
    text: "Half a thought",
    images: ["https://old.example/p"],
  });
  earlier.put({ ...old, id: "b", created, text: "Another", images: [] });
  state.drafts = createJournalDrafts(() => localStorage, account);
  await render();
  const notice = () => host.querySelector('[aria-label="Drafts from your earlier storage"]');
  expect(notice()?.textContent).toContain("You wrote 2 drafts before your account moved");
  expect(notice()?.textContent).toContain("Written for old.example");
  const press = async (label: string, at = 0) => {
    const found = [...(notice()?.querySelectorAll("button") ?? [])].filter(
      (node) => node.textContent === label,
    );
    await act(async () => found[at]?.click());
  };
  await press("Discard", 1);
  await press("Keep draft");
  await press("Discard", 1);
  await press("Discard for good");
  expect(notice()?.textContent).toContain("You wrote a draft before");
  await press("Continue as a new entry");
  expect(words()?.value).toBe("Half a thought");
  expect(notice()).toBeNull();
  // It is this storage's draft now, without the photo that only the old storage has.
  expect(state.drafts.getSnapshot()).toMatchObject([{ text: "Half a thought", images: [] }]);
  expect(state.controller.save).not.toHaveBeenCalled();
});

it("keeps the photos it can read, names the ones it can't, and saves only when all are ready", async () => {
  await render();
  await click("New entry");
  await type(words(), "A walk");
  let fail = () => {};
  vi.stubGlobal(
    "createImageBitmap",
    vi.fn(
      () =>
        new Promise((_, reject) => {
          fail = () => reject(new Error("Not a picture"));
        }),
    ),
  );
  const input = document.querySelector<HTMLInputElement>('input[type="file"][aria-label]');
  const raw = new File(["raw"], "beach.dng", { type: "image/x-adobe-dng" });
  await act(async () => {
    Object.defineProperty(input, "files", { value: [photo("one.png"), raw] });
    input?.dispatchEvent(new Event("change", { bubbles: true }));
  });
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Adding photos…");
  expect((button("Save entry") as HTMLButtonElement).disabled).toBe(true);
  await act(async () => fail());
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain(
    "“beach.dng” couldn't be added. Choose photos that this browser can open",
  );
  await click("Save entry");
  expect(vi.mocked(state.controller.save).mock.calls[0]?.[2]).toMatchObject([{ name: "one.png" }]);
});

it("keeps a photo still being made ready when its entry is closed", async () => {
  let made = (_: { width: number; height: number; close: () => void }) => {};
  vi.stubGlobal("createImageBitmap", () => new Promise((resolve) => (made = resolve)));
  const context = { fillRect: vi.fn(), drawImage: vi.fn() };
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(context as never);
  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((done) =>
    done(new Blob(["small"], { type: "image/jpeg" })),
  );
  await render();
  await click("New entry");
  await attach(new File(["raw"], "beach.heic", { type: "image/heic" }));
  await click("Close");
  const card = () => document.querySelector('section[aria-label="Unsaved draft"]');
  expect(card()?.textContent).toContain("Photo");
  await act(async () => made({ width: 40, height: 30, close: vi.fn() }));
  await act(async () => new Promise((resolve) => setTimeout(resolve)));
  await click("Continue writing");
  await click("Save entry");
  expect(vi.mocked(state.controller.save).mock.calls[0]?.[2]).toMatchObject([
    { name: "beach.jpg" },
  ]);
  vi.restoreAllMocks();
});

it("says so when a photo turns out unusable after its entry was closed", async () => {
  let fail = () => {};
  vi.stubGlobal(
    "createImageBitmap",
    () =>
      new Promise((_, reject) => {
        fail = () => reject(new Error("Not a picture"));
      }),
  );
  await render();
  await click("New entry");
  await attach(new File(["raw"], "beach.dng", { type: "image/x-adobe-dng" }));
  await click("Close");
  toast.error.mockClear();
  await act(async () => fail());
  expect(toast.error).toHaveBeenCalledWith(
    expect.stringContaining("“beach.dng” couldn't be added."),
  );
  expect(document.querySelector('section[aria-label="Unsaved draft"]')).toBeNull();
});

it("pressing Discard twice keeps the draft", async () => {
  await render();
  await click("New entry");
  await type(words(), "Do not lose this");
  await click("Close");
  await click("Discard");
  // Where "Discard" was, and with its focus.
  const pressed = document.activeElement as HTMLButtonElement;
  expect(pressed.textContent).toBe("Keep draft");
  await act(async () => pressed.click());
  expect(state.drafts.getSnapshot()).toHaveLength(1);
  expect(document.activeElement?.textContent).toBe("Discard");
  await click("Discard");
  await click("Discard for good");
  expect(state.drafts.getSnapshot()).toEqual([]);
});

it("shows every photo by month, and opens the entry a photo belongs to", async () => {
  state.entries = [{ ...entry, images: ["https://pod.example/journal/photos/a.jpg"] }];
  state.photo = () => new Promise(() => {});
  asked.search = "view=photos";
  await render();
  const wall = host.querySelector('section[aria-label="Photos"]');
  expect(wall?.textContent).toContain("1 photo");
  const photo = [...(wall?.querySelectorAll<HTMLButtonElement>(".jn-wall button") ?? [])];
  expect(photo.map((node) => node.getAttribute("aria-label"))).toEqual([
    expect.stringMatching(/^Photo 1 from “A good day”, /),
  ]);
  await act(async () => photo[0]?.click());
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain("My notes");
});

it("says what the photos page is for when there are none", async () => {
  asked.search = "view=photos";
  await render();
  expect(host.textContent).toContain("Add photos to an entry and they will all be here.");
});

it("shows Recently deleted at its own address, without the journal's entries", async () => {
  const snapshot = { status: "ready", items: [], unreadable: 0 };
  const load = vi.fn(async () => {});
  Object.assign(state, { bin: { load, getSnapshot: () => snapshot, subscribe: () => () => {} } });
  asked.search = "view=deleted";
  history.replaceState(null, "", "/journal?view=deleted");
  await render();
  expect(load).toHaveBeenCalledOnce();
  expect(host.querySelector(".jn-deleted")?.textContent).toContain("Nothing here.");
  expect(host.querySelector(".jn-entry")).toBeNull();
  const link = host.querySelector('nav[aria-label="Journal views"] a[aria-current]');
  expect(link?.textContent).toBe("Recently deleted");
});

function prepareDeletedView() {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addListener() {}, removeListener() {} }));
  const deleted = {
    url: "https://pod.example/journal/.trash/one.ttl",
    data: { ...entry, title: "Deleted words" },
    deletedAt: new Date(),
    ageMs: 0,
  };
  const snapshot = { status: "ready", items: [deleted], unreadable: 0 };
  Object.assign(state, {
    bin: { load: vi.fn(), getSnapshot: () => snapshot, subscribe: () => () => {} },
  });
}
async function showDeletedView() {
  const link = [...host.querySelectorAll("aside a")].find(
    (node) => node.textContent === "Recently deleted",
  ) as HTMLAnchorElement;
  await act(async () => {
    link.click();
    await new Promise((resolve) => requestAnimationFrame(resolve));
  });
  expect(location.search).toBe("?view=deleted");
  expect(host.querySelector(".jn-deleted")?.textContent).toContain("Deleted words");
  expect(host.querySelector("main")?.textContent).not.toContain("A good day");
}
async function journalOptions() {
  await act(async () => {
    const options = button("Journal options");
    options.focus();
    options.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", cancelable: true, bubbles: true }),
    );
  });
}
async function preparePhotos(menuItem: string, count = 1) {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addListener() {}, removeListener() {} }));
  // Keep the photo out of the timeline so only the requested action can read it.
  asked.search = "view=moods";
  history.replaceState(null, "", "/journal?view=moods");
  const picture = Promise.withResolvers<Blob>();
  const images = Array.from({ length: count }, (_, i) => `https://pod.example/journal/${i}.png`);
  const read = vi.fn(() => picture.promise);
  let active = true;
  state.active = () => active;
  state.entries = [{ ...entry, images }];
  state.photo = read;
  await render();
  expect(read).not.toHaveBeenCalled();
  await journalOptions();
  const action = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(
    (choice) => choice.textContent === menuItem,
  );
  if (!action) throw new Error(`Missing option: ${menuItem}`);
  await act(async () => action.click());
  await vi.waitFor(() => expect(read).toHaveBeenCalled());
  return {
    picture,
    read,
    switchAccount: () => {
      active = false;
    },
  };
}
const zip = "Export with photos (ZIP)";
it.each([
  "switch",
  "close",
] as const)("does not offer the former journal's ZIP when a photo fails after %s", async (leave) => {
  const { picture, switchAccount } = await preparePhotos(zip);
  const id = toast.mock.lastCall?.[1].id;
  expect(id).toBeTruthy();
  if (leave === "switch") switchAccount();
  else await act(async () => root.render(null));
  await act(async () => picture.reject(new Error("Signed out")));
  expect(saveBlob).not.toHaveBeenCalled();
  expect(toast.dismiss).toHaveBeenCalledExactlyOnceWith(id);
  expect(toast.warning).not.toHaveBeenCalled();
  expect(toast.error).not.toHaveBeenCalled();
});
it("stops reading photos and reporting progress when the exporting session ends", async () => {
  const { picture, read, switchAccount } = await preparePhotos(zip, 12);
  const started = read.mock.calls.length;
  expect(started).toBeLessThan(12);
  switchAccount();
  await act(async () => picture.reject(new Error("Signed out")));
  expect(read).toHaveBeenCalledTimes(started);
  expect(toast).toHaveBeenCalledOnce();
  expect(saveBlob).not.toHaveBeenCalled();
});
it("offers the ZIP with a missing photo to the person who requested it", async () => {
  const { picture } = await preparePhotos(zip);
  await act(async () => picture.reject(new Error("Missing photo")));
  expect(saveBlob).toHaveBeenCalledExactlyOnceWith(
    expect.any(Blob),
    expect.stringMatching(/^my-journal-.*\.zip$/),
    "application/zip",
  );
  expect(toast.warning).toHaveBeenCalledWith("1 photo couldn't be read and is not in the file.");
});
it.each([
  "saved",
  "failed",
] as const)("keeps a late %s file sheet result out of the next session", async (outcome) => {
  const sheet = Promise.withResolvers<boolean>();
  saveBlob.mockReturnValueOnce(sheet.promise);
  const { picture, switchAccount } = await preparePhotos(zip);
  await act(async () => picture.reject(new Error("Missing photo")));
  expect(saveBlob).toHaveBeenCalledOnce();
  switchAccount();
  await act(async () => {
    if (outcome === "failed") sheet.reject(new Error("Save failed"));
    else sheet.resolve(true);
  });
  expect(toast.warning).not.toHaveBeenCalled();
  expect(toast.error).not.toHaveBeenCalled();
});
it("does not print private words after the session ends during a photo read", async () => {
  const print = vi.spyOn(window, "print").mockImplementation(() => {});
  try {
    const { switchAccount, picture } = await preparePhotos("Print or save as PDF");
    switchAccount();
    await act(async () => picture.reject(new Error("Signed out")));
    expect(print).not.toHaveBeenCalled();
    expect(document.querySelector(".jn-print")?.textContent).not.toContain(entry.title);
  } finally {
    print.mockRestore();
  }
});
it.each([
  "",
  "good",
])("keeps hidden entries out of the print menu in Recently deleted after searching for ‘%s’", async (search) => {
  prepareDeletedView();
  await render();
  searched = search;
  await click("Search from the header");
  await showDeletedView();
  await journalOptions();
  const menu = document.querySelector('[role="menu"]');
  expect(menu?.textContent).toContain("Remind me to write");
  expect(menu?.textContent).not.toContain("Print");
  expect(document.querySelector(".jn-print")).toBeNull();
});

it("cancels a print job still waiting for a photo when Recently deleted opens", async () => {
  prepareDeletedView();
  const picture = Promise.withResolvers<Blob>();
  state.entries = [{ ...entry, images: ["https://pod.example/journal/one.png"] }];
  state.photo = () => picture.promise;
  const print = vi.spyOn(window, "print").mockImplementation(() => {});
  try {
    await render();
    await journalOptions();
    const action = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(
      (choice) => choice.textContent === "Print or save as PDF",
    );
    if (!action) throw new Error("Missing print option on Entries");
    await act(async () => action.click());
    expect(document.querySelector(".jn-print")).not.toBeNull();
    expect(host.textContent).toContain("Preparing pages to print");
    await showDeletedView();
    expect(document.querySelector(".jn-print")).toBeNull();
    expect(host.textContent).not.toContain("Preparing pages to print");
    await act(async () => picture.resolve(new Blob(["photo"], { type: "image/png" })));
    expect(print).not.toHaveBeenCalled();
  } finally {
    print.mockRestore();
  }
});

it("tracks the visible top of a phone browser while writing and tapping Save", async () => {
  const viewport = Object.assign(new EventTarget(), { height: 900, offsetTop: 0 });
  const listen = vi.spyOn(viewport, "addEventListener");
  vi.stubGlobal("visualViewport", viewport);
  vi.stubGlobal("innerHeight", 900);
  vi.stubGlobal("innerWidth", 375);
  vi.stubGlobal("matchMedia", () => ({ matches: true, addListener() {}, removeListener() {} }));
  await act(async () =>
    root.render(
      <>
        <WebKeyboard />
        <JournalPage />
      </>,
    ),
  );
  expect(listen.mock.calls.filter(([type]) => type === "resize")).toHaveLength(1);
  await click("New entry");
  const html = document.documentElement;
  expect(document.activeElement).toBe(words());
  viewport.height = 410;
  viewport.dispatchEvent(new Event("resize"));
  expect(html.getAttribute("data-phone-keyboard")).toBe("");
  expect(html.style.getPropertyValue("--keyboard-inset")).toBe("490px");
  viewport.offsetTop = 120;
  viewport.dispatchEvent(new Event("scroll"));
  expect(html.style.getPropertyValue("--keyboard-offset")).toBe("120px");
  expect(html.style.getPropertyValue("--keyboard-inset")).toBe("370px");
  button("Save entry").focus();
  expect(html.getAttribute("data-phone-keyboard")).toBe("");
  viewport.height = 900;
  viewport.offsetTop = 0;
  viewport.dispatchEvent(new Event("resize"));
  expect(html.hasAttribute("data-phone-keyboard")).toBe(false);
  await act(async () => root.render(null));
  expect(html.style.getPropertyValue("--keyboard-offset")).toBe("");
});
