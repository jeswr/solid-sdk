// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
import { buildMeal, SYMPTOM_TYPES, storeToTurtle } from "@jeswr/solid-health-diary";
import { beforeEach, expect, it, vi } from "vitest";
import { createDiaryStore, MANUAL_EXPOSURE_NOTE } from "../src/apps/health/lib/data/diary";
import { createDiaryPreferencesStore } from "../src/apps/health/lib/data/diary-preferences";
import { createHealthDataStore } from "../src/apps/health/lib/data/store";
import { diaryDay, diaryMonday, diaryWeek } from "../src/apps/health/lib/diary-time";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { encodeRef } from "../src/lib/refs";
import type { PodSession } from "../src/lib/session/pod-session";
import { act, click, deferred, h, mount } from "./drive-ui-dom";
import { withoutHealthSample } from "./health-no-sample";

// Radix portals must be imported after the DOM harness installs document.
const { HealthProvider } = await import("../src/apps/health/state/health-context");
const { DiaryCard } = await import("../src/apps/health/components/diary-card");
const { DiaryPatterns } = await import("../src/apps/health/components/diary-patterns");
const { DiaryView } = await import("../src/apps/health/components/diary-view");
const { SearchView } = await import("../src/apps/health/components/search-view");

const route = vi.hoisted(() => ({ query: "", replace: vi.fn() }));
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(route.query),
  usePathname: () => "/health/diary",
  useRouter: () => ({ replace: route.replace }),
}));
const ROOT = "https://diary-ui.test/",
  OWNER = `${ROOT}profile#me`;
beforeEach(() => {
  route.query = "";
  route.replace.mockClear();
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
function button(name: string, root: ParentNode = document) {
  const result = [...root.querySelectorAll("button")].find(
    (element) => (element.getAttribute("aria-label") ?? element.textContent) === name,
  );
  if (!result) throw new Error(`Missing button: ${name}`);
  return result;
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
async function setup() {
  const pod = createDemoPod({ root: ROOT });
  await withoutHealthSample(pod.fetch, ROOT, OWNER);
  const diary = createDiaryStore(pod.fetch, ROOT, OWNER);
  const at = new Date(Date.now() - 3 * 86400000);
  await diary.save(
    {
      kind: "meal",
      at,
      foods: ["Porridge"],
      ingredients: "oats",
      tags: ["breakfast"],
      note: "At home",
    },
    "meal",
  );
  await diary.save(
    {
      kind: "symptom",
      at: new Date(at.getTime() + 3 * 3600000),
      symptomType: "bloating",
      severity: 4,
      durationMinutes: 30,
      note: "Mild discomfort",
    },
    "symptom",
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
  return { diary, session, pod };
}
it("renders mixed entries, filters by type/tag and validates and saves the meal sheet", async () => {
  const { session, diary } = await setup();
  const view = await mount(h(HealthProvider, { session, children: h(DiaryView) }));
  await eventually(() => expect(view.host.querySelectorAll("article")).toHaveLength(2));
  expect(view.host.querySelectorAll("h1")).toHaveLength(1);
  await click(button("Meals", view.host));
  expect(view.host.querySelectorAll("article")).toHaveLength(1);
  expect(view.host.textContent).not.toContain("Mild discomfort");
  await click(button("Clear", view.host));
  await click(button("breakfast", view.host));
  expect(view.host.querySelectorAll("article")).toHaveLength(1);
  await click(button("Clear", view.host));
  await click(button("Log meal", view.host));
  await submit();
  expect(document.body.textContent).toContain("Enter at least one food");
  await fill("#hlt-diary-foods", "Rice bowl");
  await fill("#hlt-diary-tags", "lunch, homemade");
  await fill("#hlt-diary-note", "Searchable diary note");
  await submit();
  await eventually(() => expect(document.querySelector('[role="dialog"]')).toBeNull());
  await eventually(() => expect(view.host.textContent).toContain("Rice bowl"));
  expect((await diary.list()).filter((entry) => entry.kind === "meal")).toHaveLength(2);
});
it("offers Not recorded severity and associates a missing-date error with the date input", async () => {
  const { session, diary } = await setup();
  const view = await mount(h(HealthProvider, { session, children: h(DiaryView) }));
  await eventually(() => expect(view.host.querySelectorAll("article")).toHaveLength(2));
  await click(button("Log symptom", view.host));
  const severity = document.querySelector<HTMLSelectElement>("#hlt-diary-severity");
  expect(severity?.selectedOptions[0]?.textContent).toBe("Not recorded");
  await fill("#hlt-diary-at", "");
  await submit();
  const input = document.querySelector("#hlt-diary-at");
  expect(input?.getAttribute("aria-invalid")).toBe("true");
  expect(input?.getAttribute("aria-describedby")).toBe("hlt-diary-at-error");
  expect(document.querySelector("#hlt-diary-at-error")?.textContent).toBe(
    "Choose a date and time.",
  );
  const day = diaryDay(new Date());
  await fill("#hlt-diary-at", `${day}T00:00`);
  await submit();
  await eventually(() => expect(document.querySelector('[role="dialog"]')).toBeNull());
  const saved = (await diary.list()).find(
    (entry) => entry.at.getTime() === new Date(`${day}T00:00`).getTime(),
  );
  expect(saved).toMatchObject({ kind: "symptom", severity: null });
  await click(button("Edit bloating", view.host));
  expect(document.querySelector<HTMLSelectElement>("#hlt-diary-severity")?.value).toBe("");
  await submit();
  await eventually(() => expect(document.querySelector('[role="dialog"]')).toBeNull());
});
it("keeps each product's ingredients and metadata when a meal's names are reordered or its note changes", async () => {
  const { session, diary } = await setup();
  await diary.save(
    {
      kind: "meal",
      at: new Date(),
      foods: ["Milk", "Apricots"],
      ingredients: "milk\napricots",
      tags: [],
      note: "",
      items: [
        {
          name: "Milk",
          ingredientsText: "milk",
          offBarcode: "123",
          sourceConfidence: "off",
          declaredAllergen: ["en:milk"],
        },
        { name: "Apricots", ingredientsText: "apricots", offCategory: ["en:dried-apricots"] },
      ],
    },
    "products",
  );
  const view = await mount(h(HealthProvider, { session, children: h(DiaryView) }));
  await eventually(() => expect(view.host.textContent).toContain("Milk, Apricots"));
  await click(button("Edit Milk, Apricots", view.host));
  expect(document.querySelector<HTMLTextAreaElement>("#hlt-diary-ingredients-0")?.value).toBe(
    "milk",
  );
  expect(document.querySelector<HTMLTextAreaElement>("#hlt-diary-ingredients-1")?.value).toBe(
    "apricots",
  );
  await fill("#hlt-diary-ingredients-1", "apricots, sulphites");
  await fill("#hlt-diary-foods", "Apricots\nMilk");
  expect(document.querySelector<HTMLTextAreaElement>("#hlt-diary-ingredients-0")?.value).toBe(
    "apricots, sulphites",
  );
  expect(document.querySelector<HTMLTextAreaElement>("#hlt-diary-ingredients-1")?.value).toBe(
    "milk",
  );
  await fill("#hlt-diary-note", "Shared snack");
  await submit();
  await eventually(() => expect(document.querySelector('[role="dialog"]')).toBeNull());
  const saved = (await diary.list()).find((entry) => entry.note === "Shared snack");
  expect(saved?.kind === "meal" && saved.items).toMatchObject([
    {
      name: "Apricots",
      ingredientsText: "apricots, sulphites",
      offCategory: ["en:dried-apricots"],
    },
    {
      name: "Milk",
      ingredientsText: "milk",
      offBarcode: "123",
      sourceConfidence: "off",
      declaredAllergen: ["en:milk"],
    },
  ]);
});
it("uses local dates in the week, grouping, displayed times and search links, including DST", async () => {
  vi.stubEnv("TZ", "Pacific/Honolulu");
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-02T08:00:00Z"));
  try {
    const { session, diary } = await setup();
    const entry = await diary.save(
      {
        kind: "meal",
        at: new Date("2026-11-01T03:15:00Z"),
        foods: ["Local oats"],
        ingredients: "",
        tags: [],
        note: "",
      },
      "local",
    );
    route.query = "date=2026-10-31";
    const view = await mount(h(HealthProvider, { session, children: h(DiaryView) }));
    await eventually(() =>
      expect(view.host.querySelector(`#diary-${encodeRef(entry.url)}`)).not.toBeNull(),
    );
    const article = document.getElementById(`diary-${encodeRef(entry.url)}`);
    const day = article?.closest("section")?.getAttribute("aria-labelledby") ?? "";
    expect(document.getElementById(day)?.textContent).toMatch(/Sat,? (31 Oct|Oct 31)/);
    expect(article?.querySelector("time")?.textContent).toMatch(/^(17:15|5:15.PM)$/);
    expect(view.host.textContent).toMatch(/(25 Oct – 31 Oct|Oct 25 – Oct 31)/);
    await view.render(
      h(HealthProvider, { session, children: h(SearchView, { query: "Local oats" }) }),
    );
    await eventually(() =>
      expect(view.host.querySelector('a[href*="date=2026-10-31"]')).not.toBeNull(),
    );
    expect(diaryMonday(new Date("2026-11-02T08:00:00Z")).toISOString()).toBe(
      "2026-10-26T10:00:00.000Z",
    );
    expect(diaryWeek(new Date("2026-11-02T08:00:00Z"), "2026-02-30", 0)).toEqual(
      diaryWeek(new Date("2026-11-02T08:00:00Z"), "bad", 0),
    );
    expect(diaryWeek(new Date("2026-11-02T08:00:00Z"), "2099-01-01", 0)).toEqual(
      diaryWeek(new Date("2026-11-02T08:00:00Z"), null, 0),
    );
    vi.stubEnv("TZ", "America/New_York");
    const range = diaryWeek(new Date("2026-11-02T03:00:00Z"), null, 0);
    expect(range.end.getTime() - range.start.getTime()).toBe(169 * 3600000);
    vi.stubEnv("TZ", "America/Sao_Paulo");
    const midnightGap = diaryWeek(new Date("2018-11-04T12:00:00Z"), null, 0);
    expect(midnightGap.start.toISOString()).toBe("2018-10-29T03:00:00.000Z");
    expect(midnightGap.end.toISOString()).toBe("2018-11-05T02:00:00.000Z");
  } finally {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  }
});
it("resets pagination for a changed date, advances to today and focuses an anchor after async loading", async () => {
  const { session, diary } = await setup();
  const old = new Date();
  old.setDate(old.getDate() - 20);
  const entry = await diary.save(
    { kind: "meal", at: old, foods: ["Anchored meal"], ingredients: "", tags: [], note: "" },
    "anchor",
  );
  route.query = `date=${diaryDay(old)}`;
  window.history.replaceState(
    null,
    "",
    `/health/diary?${route.query}#diary-${encodeRef(entry.url)}`,
  );
  const scroll = vi.fn();
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
    configurable: true,
    value: scroll,
  });
  const view = await mount(h(HealthProvider, { session, children: h(DiaryView) }));
  await eventually(() => expect(document.activeElement?.id).toBe(`diary-${encodeRef(entry.url)}`));
  expect(scroll).toHaveBeenCalled();
  expect(button("Next week", view.host).disabled).toBe(false);
  await click(button("Previous week", view.host));
  route.query = `date=${diaryDay(new Date())}`;
  await view.render(h(HealthProvider, { session, children: h(DiaryView) }));
  await eventually(() => expect(view.host.querySelectorAll("article")).toHaveLength(2));
  expect(button("Next week", view.host).disabled).toBe(true);
  route.query = `date=${diaryDay(old)}`;
  await view.render(h(HealthProvider, { session, children: h(DiaryView) }));
  await eventually(() => expect(view.host.textContent).toContain("Anchored meal"));
  for (let i = 0; i < 3; i++) await click(button("Next week", view.host));
  await eventually(() => expect(button("Next week", view.host).disabled).toBe(true));
  expect(view.host.textContent).toContain(
    new Date().toLocaleDateString(undefined, { day: "numeric", month: "short" }),
  );
});
it("shares the diary listing with search and keeps results when a Health source or diary entry fails", async () => {
  const { session, diary, pod } = await setup();
  const unreadable = await diary.save(
    {
      kind: "symptom",
      at: new Date(),
      symptomType: "fatigue",
      severity: null,
      durationMinutes: null,
      note: "Unreadable",
    },
    "broken",
  );
  const reads: string[] = [];
  const scopedSession = {
    ...session,
    fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (!init?.method) {
        if (url.includes("/diary/")) reads.push(url);
        if (url === unreadable.url || url.endsWith("/medications/"))
          return new Response(null, { status: 403 });
      }
      return pod.fetch(input, init);
    },
  };
  const view = await mount(h(HealthProvider, { session: scopedSession, children: h(DiaryView) }));
  await eventually(() => expect(view.host.textContent).toContain("1 entry couldn't be read"));
  expect(view.host.querySelectorAll("article")).toHaveLength(2);
  const before = reads.length;
  await view.render(
    h(HealthProvider, {
      session: scopedSession,
      children: h(SearchView, { query: "Mild discomfort" }),
    }),
  );
  await eventually(() =>
    expect(view.host.querySelector(".hlt-search-results")?.textContent).toContain("bloating"),
  );
  expect(reads).toHaveLength(before);
  expect(view.host.textContent).toContain("Some Health records couldn't be read");
  expect(view.host.textContent).toContain("1 entry couldn't be read");
  await view.render(h(HealthProvider, { session: scopedSession, children: h(DiaryPatterns) }));
  await eventually(() => expect(view.host.textContent).toContain("1 entry couldn't be read"));
  await view.render(h(HealthProvider, { session: scopedSession, children: h(DiaryCard) }));
  await eventually(() => expect(view.host.textContent).toContain("1 entry couldn't be read"));
  expect(
    (await createHealthDataStore(pod.fetch, ROOT, OWNER).read(unreadable.url)).etag,
  ).not.toBeNull();
});
it("shows pattern counts and the dashboard summary, and finds notes in Health search", async () => {
  const { session } = await setup();
  const view = await mount(h(HealthProvider, { session, children: h(DiaryPatterns) }));
  await eventually(() => expect(view.host.querySelectorAll("tbody tr")).toHaveLength(2));
  expect(view.host.textContent).toContain("not a diagnosis or medical advice");
  const row = view.host.querySelector("tbody tr");
  expect([...(row?.querySelectorAll("td") ?? [])].slice(1).map((cell) => cell.textContent)).toEqual(
    ["1", "0", "1"],
  );
  await fill("#hlt-pattern-min", "49");
  await act(async () =>
    view.host
      .querySelector("form")
      ?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
  );
  expect(view.host.querySelector('[role="alert"]')?.textContent).toContain("Enter a window");
  await view.render(h(HealthProvider, { session, children: h(DiaryCard) }));
  await eventually(() => expect(view.host.textContent).toContain("Bloating"));
  await view.render(
    h(HealthProvider, { session, children: h(SearchView, { query: "Mild discomfort" }) }),
  );
  await eventually(() =>
    expect(view.host.querySelector('a[href^="/health/diary?date="]')?.textContent).toContain(
      "bloating",
    ),
  );
});

it("enables Coeliac for a visit, logs suspected exposure and keeps tracking only on request", async () => {
  const { session, diary, pod } = await setup();
  route.query = "mode=coeliac";
  const view = await mount(h(HealthProvider, { session, children: h(DiaryView) }));
  await eventually(() => expect(button("Keep it on", view.host).disabled).toBe(false));
  const preferences = createDiaryPreferencesStore(pod.fetch, ROOT, OWNER);
  expect((await preferences.read()).enabled).toBe(false);
  await click(button("Log meal", view.host));
  await fill("#hlt-diary-foods", "Possible gluten");
  const exposure = [...document.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')].find(
    (input) => input.closest("label")?.textContent?.includes("Contains gluten"),
  );
  if (!exposure) throw new Error("Missing gluten toggle");
  await click(exposure);
  const suspected = [...document.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')].find(
    (input) => input.closest("label")?.textContent?.includes("Suspected exposure"),
  );
  if (!suspected) throw new Error("Missing suspected toggle");
  await click(suspected);
  await submit();
  await eventually(() => expect(document.querySelector('[role="dialog"]')).toBeNull());
  const saved = (await diary.list()).find(
    (entry) => entry.kind === "meal" && entry.foods.includes("Possible gluten"),
  );
  expect(saved?.kind === "meal" && saved.exposures).toMatchObject([
    { trigger: "gluten", exposureLevel: "possible-undeclared" },
  ]);
  await click(button("Log symptom", view.host));
  expect(
    [...document.querySelectorAll<HTMLOptionElement>("#hlt-diary-type option")].map(
      (option) => option.value,
    ),
  ).toEqual(SYMPTOM_TYPES);
  await click(button("Cancel"));
  await act(async () => {
    const trigger = view.host.querySelector<HTMLSelectElement>("#hlt-diary-trigger");
    if (!trigger) throw new Error("Missing trigger selector");
    trigger.value = "lactose";
    trigger.dispatchEvent(new Event("change", { bubbles: true }));
  });
  expect((await preferences.read()).enabled).toBe(false);
  await click(button("Keep it on", view.host));
  await eventually(() =>
    expect(view.host.textContent).not.toContain("Food intolerance tracking is on for this visit."),
  );
  expect(await preferences.read()).toEqual({ enabled: true, trigger: "lactose" });
  await view.render(h(HealthProvider, { session, children: h(DiaryPatterns) }));
  await eventually(() =>
    // The gluten meal was logged just now, so its follow-up window is still open and it is
    // not counted as "not followed" (F6); the pre-diagnosis gluten warning still shows (F3).
    expect(view.host.querySelector('[aria-label="Likely triggers"]')?.textContent).toContain(
      "Don't cut out gluten yet",
    ),
  );
  expect(view.host.querySelector('[aria-label="Likely triggers"]')?.textContent).toContain(
    "No logged trigger exposures to compare yet.",
  );
  expect(view.host.textContent).toContain(
    "This is information, not medical advice — decision support, not diagnosis. Always discuss anything here with your clinician.",
  );
});
it("shows legacy Coeliac entries with their source note and no edit or delete action", async () => {
  const { session, pod } = await setup();
  const folder = `${ROOT}health/diary/meals/`,
    url = `${folder}legacy.ttl`;
  await pod.fetch(folder, { method: "PUT", headers: { "content-type": "text/turtle" }, body: "" });
  await pod.fetch(url, {
    method: "PUT",
    headers: { "content-type": "text/turtle" },
    body: await storeToTurtle(
      buildMeal(url, { startTime: new Date(), items: [{ name: "Legacy toast" }] }),
    ),
  });
  const view = await mount(h(HealthProvider, { session, children: h(DiaryView) }));
  await eventually(() => expect(view.host.textContent).toContain("Legacy toast"));
  const legacy = [...view.host.querySelectorAll("article")].find((article) =>
    article.textContent?.includes("Legacy toast"),
  );
  expect(legacy?.textContent).toContain("Logged in the Coeliac app");
  // The suite never checks access on legacy entries, so it must not call them private (F18).
  expect(legacy?.textContent).toContain("not checked here");
  expect(view.host.textContent).not.toContain("day by day. Private to you.");
  expect(legacy?.querySelectorAll("button")).toHaveLength(0);
});

it("retains legacy reads after a suite edit and refreshes them on a matching notification", async () => {
  const { session, pod } = await setup();
  const folder = `${ROOT}health/diary/meals/`,
    url = `${folder}legacy.ttl`;
  await pod.fetch(folder, { method: "PUT", headers: { "content-type": "text/turtle" }, body: "" });
  const legacyBody = async (name: string) =>
    storeToTurtle(buildMeal(url, { startTime: new Date(), items: [{ name }] }));
  await pod.fetch(url, {
    method: "PUT",
    headers: { "content-type": "text/turtle" },
    body: await legacyBody("Old toast"),
  });
  const gets: string[] = [];
  const listeners = new Set<(url: string) => void>();
  const release = deferred<void>();
  let pauseSave = false,
    savingPaused = false;
  const subscribe: PodSession["subscribe"] = (callback) => {
    listeners.add(callback);
    return () => listeners.delete(callback);
  };
  const fetch: typeof globalThis.fetch = async (input, init) => {
    if (!init?.method || init.method === "GET") gets.push(String(input));
    if (pauseSave && init?.method === "PUT" && String(input).endsWith("/meal.ttl")) {
      savingPaused = true;
      await release.promise;
    }
    return pod.fetch(input, init);
  };
  const view = await mount(
    h(HealthProvider, { session: { ...session, fetch, subscribe }, children: h(DiaryView) }),
  );
  await eventually(() => expect(button("Edit Porridge", view.host).disabled).toBe(false));
  expect(view.host.textContent).toContain("Old toast");
  await click(button("Edit Porridge", view.host));
  await fill("#hlt-diary-note", "A suite edit");
  await submit();
  await eventually(() => expect(document.querySelector('[role="dialog"]')).toBeNull());
  await eventually(() => expect(view.host.textContent).toContain("A suite edit"));
  expect(gets.filter((value) => value === url)).toHaveLength(1);
  pauseSave = true;
  await click(button("Edit Porridge", view.host));
  await fill("#hlt-diary-note", "A second suite edit");
  await submit();
  await eventually(() => expect(savingPaused).toBe(true));
  await pod.fetch(url, {
    method: "PUT",
    headers: { "content-type": "text/turtle" },
    body: await legacyBody("Fresh toast"),
  });
  await act(async () => {
    for (const callback of listeners) {
      callback(`${ROOT}health/diary/2026-11/`);
      callback(folder);
    }
    release.resolve();
  });
  await eventually(() => expect(view.host.textContent).toContain("Fresh toast"));
  expect(gets.filter((value) => value === url)).toHaveLength(2);
});

function checkbox(label: string) {
  const input = [...document.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')].find(
    (element) => element.closest("label")?.textContent?.includes(label),
  );
  if (!input) throw new Error(`Missing checkbox: ${label}`);
  return input;
}
it("waits for late settings before Log/Edit and preserves the stored trigger's manual exposure", async () => {
  const { session, diary, pod } = await setup();
  const preferences = createDiaryPreferencesStore(pod.fetch, ROOT, OWNER);
  await preferences.save({ enabled: true, trigger: "lactose" });
  await diary.save(
    {
      kind: "meal",
      at: new Date(),
      foods: ["Manual milk"],
      ingredients: "",
      tags: [],
      note: "",
      exposures: [{ trigger: "lactose", exposureLevel: "present", note: MANUAL_EXPOSURE_NOTE }],
    },
    "manual",
  );
  const gate = deferred<void>();
  const fetch: typeof globalThis.fetch = async (input, init) => {
    if (String(input) === preferences.url && (!init?.method || init.method === "GET"))
      await gate.promise;
    return pod.fetch(input, init);
  };
  const view = await mount(
    h(HealthProvider, { session: { ...session, fetch }, children: h(DiaryView) }),
  );
  await eventually(() => expect(view.host.textContent).toContain("Manual milk"));
  expect(button("Log meal", view.host).disabled).toBe(true);
  expect(button("Log symptom", view.host).disabled).toBe(true);
  expect(button("Edit Manual milk", view.host).disabled).toBe(true);
  await act(async () => gate.resolve());
  await eventually(() => expect(button("Edit Manual milk", view.host).disabled).toBe(false));
  await click(button("Edit Manual milk", view.host));
  expect(checkbox("Contains lactose").checked).toBe(true);
  for (const trigger of ["gluten", "lactose"]) {
    await act(async () => {
      const select = view.host.querySelector<HTMLSelectElement>("#hlt-diary-trigger");
      if (!select) throw new Error("Missing trigger selector");
      select.value = trigger;
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await eventually(() =>
      expect(checkbox(`Contains ${trigger}`).checked).toBe(trigger === "lactose"),
    );
  }
  await submit();
  await eventually(() => expect(document.querySelector('[role="dialog"]')).toBeNull());
  const saved = (await diary.list()).find(
    (entry) => entry.kind === "meal" && entry.foods[0] === "Manual milk",
  );
  expect(saved?.kind === "meal" && saved.exposures).toMatchObject([
    { trigger: "lactose", note: MANUAL_EXPOSURE_NOTE },
  ]);
});
it("keeps derived exposures off the manual toggle and recalculates them after an ingredient edit", async () => {
  const { session, diary, pod } = await setup();
  await createDiaryPreferencesStore(pod.fetch, ROOT, OWNER).save({
    enabled: true,
    trigger: "sulphites",
  });
  await diary.save(
    {
      kind: "meal",
      at: new Date(),
      foods: ["Recipe"],
      ingredients: "sulphur dioxide",
      tags: [],
      note: "",
    },
    "derived",
  );
  const view = await mount(h(HealthProvider, { session, children: h(DiaryView) }));
  await eventually(() => expect(button("Edit Recipe", view.host).disabled).toBe(false));
  await click(button("Edit Recipe", view.host));
  expect(checkbox("Contains sulphites").checked).toBe(false);
  await fill("#hlt-diary-note", "Still derived");
  await submit();
  await eventually(() => expect(document.querySelector('[role="dialog"]')).toBeNull());
  let saved = (await diary.list()).find((entry) => entry.note === "Still derived");
  expect(saved?.kind === "meal" && saved.exposures?.[0]).toMatchObject({ trigger: "sulphites" });
  expect(saved?.kind === "meal" && saved.exposures?.[0]?.note).not.toBe(MANUAL_EXPOSURE_NOTE);
  await click(button("Edit Recipe", view.host));
  await fill("#hlt-diary-ingredients-0", "rice flour");
  await submit();
  await eventually(() => expect(document.querySelector('[role="dialog"]')).toBeNull());
  saved = (await diary.list()).find((entry) => entry.note === "Still derived");
  expect(saved?.kind === "meal" && saved.exposures).toEqual([]);
});
it("turns visit-only tracking off locally, removes only mode from the URL and makes no settings write", async () => {
  const { session, pod } = await setup();
  route.query = "mode=coeliac&date=2026-11-11";
  window.history.replaceState(null, "", `/health/diary?${route.query}#diary-entry`);
  const writes: string[] = [];
  const fetch: typeof globalThis.fetch = (input, init) => {
    if (init?.method === "PUT" && String(input).endsWith("/diary-settings.ttl"))
      writes.push(String(input));
    return pod.fetch(input, init);
  };
  const view = await mount(
    h(HealthProvider, { session: { ...session, fetch }, children: h(DiaryView) }),
  );
  await eventually(() => expect(button("Keep it on", view.host).disabled).toBe(false));
  await click(checkbox("Track a food intolerance"));
  expect(checkbox("Track a food intolerance").checked).toBe(false);
  expect(route.replace).toHaveBeenCalledWith("/health/diary?date=2026-11-11#diary-entry", {
    scroll: false,
  });
  expect(writes).toEqual([]);
});
it("keeps settings disabled but allows logging and exposure-preserving edits after a settings read error", async () => {
  const { session, pod, diary } = await setup();
  const preferences = createDiaryPreferencesStore(pod.fetch, ROOT, OWNER);
  await preferences.save({ enabled: true, trigger: "lactose" });
  const meal = (await diary.list()).find((entry) => entry.kind === "meal");
  if (meal?.kind !== "meal") throw new Error("Missing meal");
  await diary.save(
    {
      ...meal,
      exposures: [{ trigger: "lactose", exposureLevel: "present", note: MANUAL_EXPOSURE_NOTE }],
    },
    "meal",
    meal,
  );
  route.query = "mode=coeliac";
  let fail = true;
  const writes: string[] = [];
  const fetch: typeof globalThis.fetch = (input, init) => {
    if (init?.method === "PUT" && String(input).endsWith("/diary-settings.ttl"))
      writes.push(String(input));
    if (fail && String(input) === preferences.url && (!init?.method || init.method === "GET"))
      return Promise.resolve(new Response(null, { status: 503 }));
    return pod.fetch(input, init);
  };
  const view = await mount(
    h(HealthProvider, { session: { ...session, fetch }, children: h(DiaryView) }),
  );
  await eventually(() => expect(view.host.textContent).toContain("Couldn't load diary settings"));
  expect(checkbox("Track a food intolerance").disabled).toBe(true);
  expect(button("Log meal", view.host).disabled).toBe(false);
  expect(button("Log symptom", view.host).disabled).toBe(false);
  expect(button("Edit Porridge", view.host).disabled).toBe(false);
  await click(button("Log meal", view.host));
  expect(document.querySelector('[role="dialog"]')?.textContent).not.toContain("Contains gluten");
  await fill("#hlt-diary-foods", "Rice during settings outage");
  await submit();
  await eventually(() => expect(document.querySelector('[role="dialog"]')).toBeNull());
  await click(button("Log symptom", view.host));
  await submit();
  await eventually(() => expect(document.querySelector('[role="dialog"]')).toBeNull());
  await click(button("Edit Porridge", view.host));
  expect(document.querySelector('[role="dialog"]')?.textContent).not.toContain("Contains gluten");
  await fill("#hlt-diary-note", "Edited during settings outage");
  await submit();
  await eventually(() => expect(document.querySelector('[role="dialog"]')).toBeNull());
  const edited = await diary.read(meal.url);
  expect(edited.kind === "meal" && edited.exposures).toMatchObject([
    { trigger: "lactose", exposureLevel: "present", note: MANUAL_EXPOSURE_NOTE },
  ]);
  expect(view.host.textContent).toContain("Couldn't load diary settings");
  expect(button("Retry diary settings", view.host).disabled).toBe(false);
  expect(writes).toEqual([]);
  fail = false;
  await click(button("Retry diary settings", view.host));
  await eventually(() => expect(checkbox("Track a food intolerance").disabled).toBe(false));
  expect(view.host.querySelector<HTMLSelectElement>("#hlt-diary-trigger")?.value).toBe("lactose");
  expect(writes).toEqual([]);
});

it("revalidates legacy listings on storage-root notifications and retries failed documents", async () => {
  const { session, pod } = await setup();
  const folder = `${ROOT}health/diary/meals/${new Date().toISOString().slice(0, 7).replace("-", "/")}/`;
  const original = `${folder}original.ttl`,
    added = `${folder}added.ttl`;
  for (const path of ["meals/", `meals/${new Date().getUTCFullYear()}/`, folder]) {
    await pod.fetch(path.startsWith(ROOT) ? path : `${ROOT}health/diary/${path}`, {
      method: "PUT",
      headers: { "content-type": "text/turtle" },
      body: "",
    });
  }
  const put = async (url: string, name: string) =>
    pod.fetch(url, {
      method: "PUT",
      headers: { "content-type": "text/turtle" },
      body: await storeToTurtle(buildMeal(url, { startTime: new Date(), items: [{ name }] })),
    });
  await put(original, "Original meal");
  const gets: string[] = [],
    listeners = new Set<(url: string) => void>();
  let fail = false;
  const fetch: typeof globalThis.fetch = (input, init) => {
    const url = String(input);
    if (!init?.method) {
      if (url.includes("/diary/meals/") || url.includes("/diary/symptoms/")) gets.push(url);
      if (fail && url === added) return Promise.resolve(new Response(null, { status: 503 }));
    }
    return pod.fetch(input, init);
  };
  const subscribe: PodSession["subscribe"] = (callback) => {
    listeners.add(callback);
    return () => listeners.delete(callback);
  };
  const view = await mount(
    h(HealthProvider, { session: { ...session, fetch, subscribe }, children: h(DiaryView) }),
  );
  await eventually(() => expect(view.host.textContent).toContain("Original meal"));
  await put(added, "Added elsewhere");
  gets.length = 0;
  await act(async () => {
    for (const notify of listeners) notify(ROOT);
  });
  await eventually(() => expect(view.host.textContent).toContain("Added elsewhere"));
  expect(gets.filter((url) => !url.endsWith("/"))).toEqual([added]);
  // A targeted notification discards this document, then focus retries its failed read.
  fail = true;
  await act(async () => {
    for (const notify of listeners) notify(added);
  });
  await eventually(() => expect(view.host.textContent).toContain("1 entry couldn't be read"));
  fail = false;
  gets.length = 0;
  await act(async () => {
    for (const notify of listeners) notify(ROOT);
  });
  await eventually(() => {
    expect(view.host.textContent).toContain("Added elsewhere");
    expect(view.host.textContent).not.toContain("1 entry couldn't be read");
  });
  expect(gets.filter((url) => !url.endsWith("/"))).toEqual([added]);
});

async function refusedSession(deleteFails: boolean) {
  const { session, pod } = await setup();
  let loosened = false;
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (deleteFails && init?.method === "DELETE" && url.includes("/diary/"))
      return new Response(null, { status: 500 });
    const response = await session.fetch(input, init);
    if (init?.method === "PUT" && /\/diary\/[^/]+\/[^/]*\.ttl$/.test(url) && !loosened) {
      loosened = true;
      await session.fetch(`${url}.acl`, {
        method: "PUT",
        headers: { "content-type": "text/turtle" },
        body: `@prefix acl: <http://www.w3.org/ns/auth/acl#>. @prefix foaf: <http://xmlns.com/foaf/0.1/>.
<${url}.acl#p> a acl:Authorization; acl:agentClass foaf:Agent; acl:accessTo <${url}>; acl:mode acl:Read.`,
      });
    }
    return response;
  };
  return { session: { ...session, fetch }, pod };
}
async function logRefusedMeal(session: PodSession) {
  const view = await mount(h(HealthProvider, { session, children: h(DiaryView) }));
  await eventually(() => expect(view.host.querySelectorAll("article")).toHaveLength(2));
  await click(button("Log meal", view.host));
  await fill("#hlt-diary-foods", "Refused dish");
  await submit();
  return view;
}
it("tells the user a new entry was removed because it could not be confirmed private", async () => {
  const { session } = await refusedSession(false);
  await logRefusedMeal(session);
  const text = "Not saved: we removed it because we couldn't confirm it is private to you.";
  await eventually(() =>
    expect(document.querySelector('[role="dialog"] .hlt-diary-failure')?.textContent).toBe(text),
  );
  // The save toast announces the same words; the sheet does not announce them a second time (D3).
  expect(
    [...document.querySelectorAll('[role="dialog"] [role="alert"]')].map((e) => e.textContent),
  ).not.toContain(text);
  expect(document.body.textContent).not.toContain("check your connection");
});
it("tells the user a stored entry could not be confirmed private when it was not removed", async () => {
  const { session } = await refusedSession(true);
  await logRefusedMeal(session);
  await eventually(() =>
    expect(document.querySelector('[role="dialog"] .hlt-diary-failure')?.textContent).toBe(
      "Saved, but we couldn't confirm it is private to you. Check who can access your Health folder.",
    ),
  );
});
it("shows the pre-diagnosis gluten warning above the likely triggers", async () => {
  const { session, diary } = await setup();
  const when = new Date(Date.now() - 4 * 86400000);
  await diary.save(
    {
      kind: "meal",
      at: when,
      foods: ["Toast"],
      ingredients: "",
      tags: [],
      note: "",
      exposures: [{ trigger: "gluten", exposureLevel: "present", note: MANUAL_EXPOSURE_NOTE }],
    },
    "gluten-meal",
  );
  route.query = "mode=coeliac";
  const view = await mount(h(HealthProvider, { session, children: h(DiaryPatterns) }));
  await eventually(() =>
    expect(view.host.querySelector('[aria-label="Likely triggers"]')?.textContent).toContain(
      "Don't cut out gluten yet",
    ),
  );
});

it("refuses a date outside 1900 to 2100 in the sheet instead of failing the save (Diary F14)", async () => {
  const { session, diary } = await setup();
  const view = await mount(h(HealthProvider, { session, children: h(DiaryView) }));
  await eventually(() => expect(view.host.querySelectorAll("article")).toHaveLength(2));
  const before = (await diary.list()).length;
  await click(button("Log symptom", view.host));
  await fill("#hlt-diary-at", "1850-01-01T09:30");
  await submit();
  expect(document.querySelector("#hlt-diary-at-error")?.textContent).toBe(
    "Choose a date between the years 1900 and 2100.",
  );
  expect(document.querySelector('[role="dialog"]')).not.toBeNull();
  expect(await diary.list()).toHaveLength(before);
});

it("keeps another writer's manual absent exposure when the box stays unchecked (Diary F15)", async () => {
  const { session, diary, pod } = await setup();
  await createDiaryPreferencesStore(pod.fetch, ROOT, OWNER).save({
    enabled: true,
    trigger: "lactose",
  });
  await diary.save(
    {
      kind: "meal",
      at: new Date(),
      foods: ["Checked milk"],
      ingredients: "",
      tags: [],
      note: "",
      exposures: [{ trigger: "lactose", exposureLevel: "absent", note: MANUAL_EXPOSURE_NOTE }],
    },
    "absent",
  );
  const view = await mount(h(HealthProvider, { session, children: h(DiaryView) }));
  await eventually(() => expect(button("Edit Checked milk", view.host).disabled).toBe(false));
  await click(button("Edit Checked milk", view.host));
  await fill("#hlt-diary-note", "Edited");
  await submit();
  await eventually(() => expect(document.querySelector('[role="dialog"]')).toBeNull());
  const saved = (await diary.list()).find(
    (entry) => entry.kind === "meal" && entry.foods[0] === "Checked milk",
  );
  expect(saved?.note).toBe("Edited");
  expect(saved?.kind === "meal" && saved.exposures).toMatchObject([
    { trigger: "lactose", exposureLevel: "absent", note: MANUAL_EXPOSURE_NOTE },
  ]);
});

it("offers a reset instead of a connection error for settings this build cannot read (Diary F13)", async () => {
  const { session, pod } = await setup();
  const preferences = createDiaryPreferencesStore(pod.fetch, ROOT, OWNER);
  await preferences.save({ enabled: true, trigger: "lactose" });
  // A trigger slug from a newer build (or a hand edit) in an otherwise readable file.
  const stored = await pod.fetch(preferences.url, { headers: { accept: "text/turtle" } });
  const turtle = (await stored.text()).replace('"lactose"', '"future-class"');
  expect(turtle).toContain('"future-class"');
  const put = await pod.fetch(preferences.url, {
    method: "PUT",
    headers: { "content-type": "text/turtle", "if-match": stored.headers.get("etag") ?? "" },
    body: turtle,
  });
  expect(put.ok).toBe(true);
  await expect(preferences.read()).rejects.toThrow("Invalid diary trigger class");
  const view = await mount(h(HealthProvider, { session, children: h(DiaryView) }));
  await eventually(() => expect(view.host.textContent).toContain("doesn't recognise"));
  expect(view.host.textContent).not.toContain("Check your connection");
  expect(checkbox("Track a food intolerance").disabled).toBe(true);
  await click(button("Reset diary settings", view.host));
  await eventually(() => expect(checkbox("Track a food intolerance").disabled).toBe(false));
  // The trigger is reset; the stored on/off choice is kept.
  expect(await preferences.read()).toEqual({ enabled: true, trigger: "gluten" });
  expect(checkbox("Track a food intolerance").checked).toBe(true);
  expect(view.host.textContent).not.toContain("doesn't recognise");
  // Settings another app wrote in a form this build reads are kept, not reset to the defaults.
  await preferences.save({ enabled: true, trigger: "lactose" });
  expect(await preferences.reset()).toEqual({ enabled: true, trigger: "lactose" });
  expect(await preferences.read()).toEqual({ enabled: true, trigger: "lactose" });
});

it("shows emergency guidance on Patterns with intolerance tracking off (H6)", async () => {
  const { session, diary } = await setup();
  await diary.save(
    {
      kind: "symptom",
      at: new Date(Date.now() - 86400000),
      symptomType: "anaphylaxis",
      severity: 9,
      durationMinutes: 30,
      note: "",
    },
    "emergency",
  );
  route.query = "";
  const view = await mount(h(HealthProvider, { session, children: h(DiaryPatterns) }));
  await eventually(() =>
    expect(view.host.querySelector('[aria-label="Medical emergency guidance"]')).not.toBeNull(),
  );
  expect(view.host.querySelector('[aria-label="Likely triggers"]')).toBeNull();
});

it("shows the stored settings after a save that was kept but not confirmed private (D1)", async () => {
  const { session, pod } = await setup();
  const preferences = createDiaryPreferencesStore(pod.fetch, ROOT, OWNER);
  await preferences.save({ enabled: true, trigger: "lactose" });
  let loosened = false;
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const url = String(input);
    const response = await session.fetch(input, init);
    if (init?.method === "PUT" && url === preferences.url && !loosened) {
      loosened = true;
      await session.fetch(`${url}.acl`, {
        method: "PUT",
        headers: { "content-type": "text/turtle" },
        body: `@prefix acl: <http://www.w3.org/ns/auth/acl#>. @prefix foaf: <http://xmlns.com/foaf/0.1/>.
<${url}.acl#p> a acl:Authorization; acl:agentClass foaf:Agent; acl:accessTo <${url}>; acl:mode acl:Read.`,
      });
    }
    return response;
  };
  const view = await mount(
    h(HealthProvider, { session: { ...session, fetch }, children: h(DiaryView) }),
  );
  const select = () => view.host.querySelector<HTMLSelectElement>("#hlt-diary-trigger");
  await eventually(() => expect(select()?.disabled).toBe(false));
  await act(async () => {
    const element = select();
    if (!element) throw new Error("Missing trigger selector");
    element.value = "gluten";
    element.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await eventually(() =>
    expect(view.host.textContent).toContain("Saved, but we couldn't confirm it is private to you"),
  );
  expect((await preferences.read()).trigger).toBe("gluten");
  expect(select()?.value).toBe("gluten");
});
// Search and links could only open the Diary at this week.
it("opens the entry an address asks for in its own week, once, and says when it has gone", async () => {
  const { session, diary } = await setup();
  const old = new Date(Date.now() - 40 * 86400000);
  const entry = await diary.save(
    { kind: "meal", at: old, foods: ["Asked soup"], ingredients: "", tags: [], note: "Salty" },
    "asked",
  );
  const show = () => h(HealthProvider, { session, children: h(DiaryView) });
  route.query = `open=${encodeRef(entry.url)}`;
  const view = await mount(show());
  await eventually(() =>
    expect(document.querySelector<HTMLTextAreaElement>("#hlt-diary-note")?.value).toBe("Salty"),
  );
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Edit meal");
  await click(button("Cancel"));
  expect(route.replace).toHaveBeenCalledWith(`/health/diary?date=${diaryDay(old)}`, {
    scroll: false,
  });
  route.query = `date=${diaryDay(old)}`;
  await view.render(show());
  await eventually(() => expect(view.host.textContent).toContain("Asked soup"));
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  // The same one again, from a search made here.
  route.query = `open=${encodeRef(entry.url)}`;
  await view.render(show());
  await eventually(() => expect(document.querySelector('[role="dialog"]')).not.toBeNull());
  await click(button("Cancel"));
  for (const gone of [encodeRef(`${diary.base}2026-01/gone.ttl`), "x"]) {
    route.query = `open=${gone}`;
    await view.render(show());
    await eventually(() =>
      expect(view.host.textContent).toContain("That entry is no longer in your diary."),
    );
  }
  await view.unmount();
});
// It said to try again, with nothing to press.
it("tries again when the entry an address asks for can't be read", async () => {
  const { session, diary } = await setup();
  const [entry] = await diary.list();
  if (!entry) throw new Error("No entry");
  let down = true;
  const failing: PodSession = {
    ...session,
    fetch: async (input, init) =>
      down && String(input) === entry.url
        ? new Response(null, { status: 503 })
        : session.fetch(input, init),
  };
  route.query = `open=${encodeRef(entry.url)}`;
  const view = await mount(h(HealthProvider, { session: failing, children: h(DiaryView) }));
  await eventually(() =>
    expect(view.host.textContent).toContain("Couldn't open that entry. Check your connection"),
  );
  const again = () =>
    click(button("Try again", view.host.querySelector('[role="alert"]') ?? undefined));
  await again();
  await eventually(() => expect(view.host.textContent).toContain("Couldn't open that entry."));
  down = false;
  await again();
  await eventually(() => expect(document.querySelector('[role="dialog"]')).not.toBeNull());
  expect(view.host.textContent).not.toContain("Couldn't open that entry.");
  await view.unmount();
});

// AUTHORED-BY GPT-6.3 Astra
it("lists only the scheduled dates of the diary week and finds allergy reactions", async () => {
  const { session, pod } = await setup();
  const { saveRecord } = await import("../src/apps/health/lib/data/records");
  const { saveAllergy, blankAllergy } = await import("../src/apps/health/lib/data/allergies");
  const store = createHealthDataStore(pod.fetch, ROOT, OWNER);
  const today = new Date();
  await saveRecord(
    store,
    OWNER,
    "medications",
    "pill",
    {
      name: "Calendar pill",
      dose: "one",
      note: "",
      frequency: "days",
      interval: 2,
      times: ["08:00"],
      date: diaryDay(new Date(today.getFullYear(), today.getMonth(), today.getDate() - 7)),
      timeZone: "Europe/London",
    },
    { create: true },
    today,
  );
  await saveAllergy(store, "milk", { ...blankAllergy, name: "Milk", reaction: "Wheezing" });
  const view = await mount(h(HealthProvider, { session, children: h(DiaryView) }));
  await eventually(() =>
    expect(view.host.querySelectorAll('[aria-label="Medicine schedule"] li')).toHaveLength(3),
  );
  const search = await mount(
    h(HealthProvider, { session, children: h(SearchView, { query: "Wheezing" }) }),
  );
  await eventually(() =>
    expect(
      search.host.querySelector('a[href="/health/medications#allergies"]')?.textContent,
    ).toContain("Milk"),
  );
});

it("finds reactions in Health search without indexing private allergy notes", async () => {
  const { session, pod } = await setup();
  const { saveAllergy, blankAllergy } = await import("../src/apps/health/lib/data/allergies");
  const store = createHealthDataStore(pod.fetch, ROOT, OWNER);
  await saveAllergy(store, "milk", {
    ...blankAllergy,
    name: "Milk",
    reaction: "Hives",
    note: "ConfidentialXYZ",
  });
  const search = await mount(
    h(HealthProvider, { session, children: h(SearchView, { query: "Hives" }) }),
  );
  await eventually(() =>
    expect(
      search.host.querySelector('a[href="/health/medications#allergies"]')?.textContent,
    ).toContain("Milk"),
  );
  await search.render(
    h(HealthProvider, { session, children: h(SearchView, { query: "ConfidentialXYZ" }) }),
  );
  expect(search.host.textContent).toContain("No matches in Health");
});
