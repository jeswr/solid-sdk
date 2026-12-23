// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Fable 5.2
import AxeBuilder from "@axe-core/playwright";
import { expect, type Locator, type Page } from "@playwright/test";
import { seedDemoSession } from "../demo-session";

const ROOT = "https://alice.demo.pod/";
/**
 * Change the durable pod as another tab would, then send its real change notification: one more
 * commit on the stored log (src/lib/demo-pod/storage.ts), which the open tab then reads.
 */
export async function editDemo(
  page: Page,
  edits: { path: string; body: string | null }[] | "no-calendars",
) {
  return page.evaluate(
    async ({ root, edits }) => {
      const pod = window.__suiteDemoPod;
      if (!pod) throw new Error("Demo pod fixture is unavailable");
      const { resources, etagSeq } = pod.snapshot();
      const changes =
        edits === "no-calendars"
          ? resources
              .filter(
                ([url]) =>
                  url.startsWith(`${root}calendar/`) ||
                  url === `${root}settings/privateTypeIndex.ttl`,
              )
              .map(([url]) => ({ path: url.slice(root.length), body: null }))
          : edits;
      const originals: { path: string; body: string }[] = [];
      const entry = {
        etagSeq: etagSeq + changes.length,
        containers: [],
        resources: changes.map((edit, index) => {
          const url = new URL(edit.path, root).href;
          // A file put back after its removal is no longer in the pod: any other shows its shape.
          const previous = resources.find(([key]) => key === url)?.[1];
          if (previous)
            originals.push({ path: edit.path, body: new TextDecoder().decode(previous.body) });
          return [
            url,
            edit.body === null
              ? null
              : {
                  ...(previous ?? {
                    contentType: "text/turtle",
                    created: Date.now(),
                    modified: Date.now(),
                  }),
                  body: new TextEncoder().encode(edit.body),
                  etag: `"regression-${etagSeq + index + 1}"`,
                },
          ];
        }),
      };
      const request = indexedDB.open("solid-suite-demo", 1);
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction("pods", "readwrite");
        const store = tx.objectStore("pods");
        const keys = store.getAllKeys();
        keys.onsuccess = () => {
          const [log, revision, number] = keys.result.at(-1) as [string, string, number];
          store.put(entry, [log, revision, number + 1]);
        };
        tx.oncomplete = () => resolve();
        tx.onabort = tx.onerror = () => reject(tx.error);
      });
      db.close();
      const channel = new BroadcastChannel("solid-suite-demo-changes");
      channel.postMessage(root);
      channel.close();
      return originals;
    },
    { root: ROOT, edits },
  );
}

export async function accessible(page: Page) {
  await expect(page).toHaveTitle(/Calendar/);
  await page.evaluate(() => document.fonts.ready);
  // Every best-practice rule is on (review F13), including landmark-unique and heading-order,
  // which stayed off until the shell's two toast regions and the load-failure heading level were
  // fixed (sst-46o4). The popper outside every landmark was the suite-ui IconButton tooltip, which
  // a focused icon button (Details focuses Close) portals to <body>: that transient tooltip alone
  // is checked without the region rule, every other popper with it.
  const tooltips = await page.evaluate(() => {
    const wrappers = new Set<Element>();
    for (const content of document.querySelectorAll('[data-slot="tooltip-content"]')) {
      const wrapper = content.closest("[data-radix-popper-content-wrapper]");
      if (wrapper) wrappers.add(wrapper);
    }
    for (const wrapper of wrappers) wrapper.setAttribute("data-axe-tooltip", "");
    return wrappers.size;
  });
  const axe = () =>
    new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "best-practice"]);
  const results = await axe().exclude("[data-axe-tooltip]").analyze();
  expect(results.violations).toEqual([]);
  if (tooltips) {
    const tooltip = await axe().include("[data-axe-tooltip]").disableRules(["region"]).analyze();
    expect(tooltip.violations).toEqual([]);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
}

/** Picks a view in the toolbar's segmented Month | Week | Day | Agenda control. */
export async function chooseView(page: Page, view: string) {
  const option = page
    .getByRole("radiogroup", { name: "Calendar view", exact: true })
    .getByRole("radio", { name: view.charAt(0).toUpperCase() + view.slice(1), exact: true });
  await option.click();
  await expect(option).toHaveAttribute("aria-checked", "true");
}

export function eventEditor(page: Page) {
  return (page.viewportSize()?.width ?? 1280) >= 1024
    ? page.getByRole("dialog", { name: /^(New|Edit) event$/ })
    : page.getByRole("region", { name: /^(New|Edit) event$/ });
}

/** Everything changed so far has reached the pod ("Saved" itself shows only for a moment). */
export async function saved(page: Page) {
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          JSON.parse(
            localStorage.getItem("suite:calendar:outbox:https://alice.demo.pod/profile/card#me") ??
              '{"writes":[]}',
          ).writes.length,
      ),
    )
    .toBe(0);
  await expect(page.locator(".cal-sync-status")).toHaveText(/^(Saved)?$/);
}

/** Time zone, repeat and reminders are behind one summary line in the editor. */
export async function openOptions(form: Locator) {
  await form.locator(".cal-options > summary").click();
  await expect(form.getByRole("combobox", { name: "Frequency", exact: true })).toBeVisible();
}

export async function prepareCalendar(page: Page) {
  await seedDemoSession(page);
  await page.clock.setFixedTime(new Date("2026-11-01T12:00:00Z"));
}
