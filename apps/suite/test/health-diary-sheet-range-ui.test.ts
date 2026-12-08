// AUTHORED-BY Claude Fable 5.2
import { buildMeal } from "@jeswr/solid-health-diary";
import { beforeEach, expect, it, vi } from "vitest";
import { createDiaryStore } from "../src/apps/health/lib/data/diary";
import { createHealthDataStore } from "../src/apps/health/lib/data/store";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import type { PodSession } from "../src/lib/session/pod-session";
import { act, h, mount } from "./drive-ui-dom";

// Radix portals must be imported after the DOM harness installs document.
const { HealthProvider } = await import("../src/apps/health/state/health-context");
const { DiarySheet } = await import("../src/apps/health/components/diary-sheet");

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(""),
  usePathname: () => "/health/diary",
  useRouter: () => ({ replace: vi.fn() }),
}));
const ROOT = "https://diary-range-ui.test/",
  OWNER = `${ROOT}profile#me`;
/** A time another app (or an older build) stored, outside the years this app files under. */
const OLD = new Date("1850-06-01T12:00:00Z");
beforeEach(() => {
  window.history.replaceState(null, "", "/health/diary");
  vi.stubGlobal("matchMedia", window.matchMedia);
});
async function eventually(assert: () => void) {
  await vi.waitFor(
    async () => {
      await act(async () => {});
      assert();
    },
    { timeout: 5000 },
  );
}
async function fill(selector: string, value: string) {
  const element = document.querySelector<HTMLInputElement | HTMLTextAreaElement>(selector);
  if (!element) throw new Error(`Missing field: ${selector}`);
  const prototype =
    element.tagName === "TEXTAREA"
      ? window.HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(prototype, "value")?.set?.call(element, value);
    element.dispatchEvent(new Event("input", { bubbles: true }));
    element.dispatchEvent(new Event("change", { bubbles: true }));
  });
}
async function submit() {
  const form = document.querySelector('[role="dialog"] form');
  if (!form) throw new Error("Missing diary form");
  await act(async () =>
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
  );
}
async function openOldEntry() {
  const pod = createDemoPod({ root: ROOT });
  const diary = createDiaryStore(pod.fetch, ROOT, OWNER);
  const first = await diary.save(
    {
      kind: "meal",
      at: new Date("2026-11-01T12:00:00Z"),
      foods: ["Oats"],
      ingredients: "",
      tags: [],
      note: "",
    },
    "old",
  );
  await createHealthDataStore(pod.fetch, ROOT, OWNER).write(
    first.url,
    buildMeal(first.url, { startTime: OLD, items: [{ name: "Oats" }] }),
    { etag: first.etag as string },
  );
  const entry = await diary.read(first.url);
  expect(entry.at).toEqual(OLD);
  const session: PodSession = {
    mode: "demo",
    webId: OWNER,
    storageUrl: ROOT,
    displayName: "Alice",
    fetch: pod.fetch,
    subscribe: pod.subscribe,
    reset: async () => {},
  };
  const onClose = vi.fn();
  await mount(
    h(HealthProvider, { session, children: h(DiarySheet, { kind: "meal", entry, onClose }) }),
  );
  await eventually(() => expect(document.querySelector('[role="dialog"] form')).not.toBeNull());
  return { diary, entry, onClose };
}

it("saves an edit to an entry whose stored time is outside 1900 to 2100 when the time is left alone", async () => {
  const { diary, entry, onClose } = await openOldEntry();
  await fill("#hlt-diary-note", "Corrected note");
  await submit();
  await eventually(() => expect(onClose).toHaveBeenCalledTimes(1));
  expect(document.querySelector("#hlt-diary-at-error")?.textContent).toBe("");
  // Saved where it is stored, with its time untouched.
  expect(await diary.read(entry.url)).toMatchObject({ at: OLD, note: "Corrected note" });
});

it("still refuses a newly entered time outside 1900 to 2100 on that entry", async () => {
  const { diary, entry, onClose } = await openOldEntry();
  await fill("#hlt-diary-at", "1851-06-01T09:30");
  await fill("#hlt-diary-note", "Corrected note");
  await submit();
  expect(document.querySelector("#hlt-diary-at-error")?.textContent).toBe(
    "Choose a date between the years 1900 and 2100.",
  );
  expect(onClose).not.toHaveBeenCalled();
  expect(await diary.read(entry.url)).toMatchObject({ at: OLD, note: "" });
});
