// AUTHORED-BY Claude Opus 5.5
// sst-qwbs (Diary F4): Patterns reruns its pairwise analysis only when the entries, the window
// or the minute clock change, not on every render (for example while typing in the window form).
import { expect, it, vi } from "vitest";
import { createDiaryStore } from "../src/apps/health/lib/data/diary";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import type { PodSession } from "../src/lib/session/pod-session";
import { act, h, mount } from "./drive-ui-dom";

const calls = vi.hoisted(() => ({ patterns: 0, triggers: 0 }));
vi.mock("../src/apps/health/lib/data/diary", async (original) => {
  const actual = await original<typeof import("../src/apps/health/lib/data/diary")>();
  return {
    ...actual,
    diaryPatterns: (...args: Parameters<typeof actual.diaryPatterns>) => {
      // The form's validation calls it with no entries; count only analyses of the diary.
      if (args[0].length) calls.patterns++;
      return actual.diaryPatterns(...args);
    },
    likelyDiaryTriggers: (...args: Parameters<typeof actual.likelyDiaryTriggers>) => {
      calls.triggers++;
      return actual.likelyDiaryTriggers(...args);
    },
  };
});
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/health/diary/patterns",
  useRouter: () => ({ replace: vi.fn() }),
}));
const { HealthProvider } = await import("../src/apps/health/state/health-context");
const { DiaryPatterns } = await import("../src/apps/health/components/diary-patterns");

const ROOT = "https://patterns-memo.test/",
  OWNER = `${ROOT}profile#me`;

async function type(selector: string, value: string) {
  const element = document.querySelector<HTMLInputElement>(selector);
  if (!element) throw new Error(`Missing field: ${selector}`);
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(element, value);
    element.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

it("does not rerun the analysis while the window form is edited", async () => {
  const pod = createDemoPod({ root: ROOT });
  const at = new Date(Date.now() - 3 * 86400000);
  await createDiaryStore(pod.fetch, ROOT, OWNER).save(
    { kind: "meal", at, foods: ["Porridge"], ingredients: "", tags: [], note: "" },
    "meal",
  );
  const session: PodSession = {
    mode: "demo",
    webId: OWNER,
    storageUrl: ROOT,
    displayName: "Alice",
    fetch: pod.fetch,
    subscribe: pod.subscribe,
    reset: async () => {},
  };
  const view = await mount(h(HealthProvider, { session, children: h(DiaryPatterns) }));
  await vi.waitFor(
    async () => {
      await act(async () => {});
      expect(calls.patterns).toBeGreaterThan(0);
    },
    { timeout: 10000 },
  );
  // Let the initial load settle (a slow runner may still deliver a refreshed entry list) so only
  // the typing below is measured.
  let before = { ...calls };
  await vi.waitFor(
    async () => {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 250));
      });
      const settled = { ...calls };
      const stable = settled.patterns === before.patterns && settled.triggers === before.triggers;
      before = settled;
      expect(stable).toBe(true);
    },
    { timeout: 10000, interval: 0 },
  );
  // Typing re-renders the view; the entries, window and clock are unchanged.
  for (const value of ["3", "4", "5"]) await type("#hlt-pattern-min", value);
  expect(calls).toEqual(before);
  expect(view.host.textContent).toContain("Diary patterns");
});
