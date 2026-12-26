// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { readdir } from "node:fs/promises";
import { expect, it, vi } from "vitest";
import { ensureSample } from "../src/apps/health/demo/sample";
import { keepEntry } from "../src/apps/health/lib/browser/pending";
import { pageHeading } from "../src/apps/health/lib/page-heading";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import type { SessionResult } from "../src/lib/session/types";
import { act, click, deferred, h, mount } from "./drive-ui-dom";
import { control, eventually, field, healthUi } from "./health-ui-harness";

const route = vi.hoisted(() => ({ path: "/health/medications" }));
const session = vi.hoisted(() => ({ state: { status: "loading" } as unknown }));
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => route.path,
  useParams: () => ({}),
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), prefetch: vi.fn() }),
}));
vi.mock("@/lib/session/pod-session", () => ({
  PodSessionProvider: ({ children }: { children: unknown }) => children,
  usePodSessionState: () => session.state as SessionResult,
}));
const { HealthApp } = await import("../src/apps/health/components/health-app");

it("knows what each of Health's pages is called from its address", async () => {
  const root = new URL("../src/app/(suite)/health/", import.meta.url);
  const pages = (await readdir(root, { recursive: true }))
    .filter((file) => file.endsWith("page.tsx"))
    .map((file) => `/health/${file}`.replace(/\/page\.tsx$/, ""));
  expect(pages.length).toBeGreaterThan(10);
  for (const page of pages) {
    const path = page.replace("[metric]", "heartRate").replace("[ref]", "abc");
    expect(pageHeading(path), path).not.toBe("Health");
  }
  expect(pageHeading("/health/")).toBe("Summary");
  expect(pageHeading("/health/m/heartRate")).toBe("Heart rate");
  expect(pageHeading("/health/w/abc")).toBe("Workout");
  expect(pageHeading("/health/m/other")).toBe("Health");
});

// The whole page said "Opening Health", without a menu, for as long as the demo took to fill.
it("shows the page's name and Health's menu before the pod has opened", async () => {
  vi.stubGlobal("matchMedia", window.matchMedia);
  vi.stubGlobal("sessionStorage", window.sessionStorage);
  const view = await mount(h(HealthApp, { children: h("p", null, "The page") }));
  const waiting = () => {
    expect(view.host.querySelector("h1")?.textContent).toBe("Medicines");
    expect(view.host.querySelectorAll("h1")).toHaveLength(1);
    expect(view.host.querySelector('nav[aria-label="Health"]')).not.toBeNull();
    expect(view.host.textContent).not.toContain("The page");
    expect(view.host.textContent).not.toContain("Only you can see this");
  };
  await eventually(waiting);
  expect(view.host.querySelector('[aria-label="Loading Health"]')).not.toBeNull();

  const pod = createDemoPod({ root: "https://opening.test/" });
  const held = deferred<void>();
  await act(async () => {
    session.state = {
      status: "ready",
      session: {
        mode: "demo",
        webId: "https://opening.test/profile#me",
        displayName: "Alice",
        storageUrl: "https://opening.test/",
        fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
          await held.promise;
          return pod.fetch(input, init);
        },
        subscribe: pod.subscribe,
        reset: async () => {},
      },
    };
  });
  await view.render(h(HealthApp, { children: h("p", null, "The page") }));
  await eventually(() =>
    expect(
      view.host.querySelector('[aria-label="Preparing private Health storage"]'),
    ).not.toBeNull(),
  );
  waiting();
  held.resolve();
  await eventually(() => expect(view.host.textContent).toContain("The page"));
  await eventually(() => expect(view.host.textContent).toContain("Only you can see this"));
  await view.unmount();
});

it("does not promise that a local copy is visible only to the account owner", async () => {
  vi.stubGlobal("sessionStorage", window.sessionStorage);
  route.path = "/health";
  const ui = await healthUi("https://opening-local.test/");
  session.state = { status: "ready", session: ui.session };
  Object.defineProperty(navigator, "onLine", { configurable: true, value: false });
  try {
    await act(async () => window.dispatchEvent(new Event("offline")));
    keepEntry(ui.session, {
      id: crypto.randomUUID(),
      type: "reading",
      at: new Date().toISOString(),
      parts: [{ kind: "steps", value: 847 }],
      note: "A walk",
    });
    const view = await mount(h(HealthApp, { children: h("p", null, "The page") }));
    await eventually(() => expect(view.host.textContent).toContain("Waiting to send"));
    expect(view.host.textContent).not.toContain("Only you can see this");
    await view.unmount();
  } finally {
    Reflect.deleteProperty(navigator, "onLine");
    await act(async () => window.dispatchEvent(new Event("online")));
  }
});

it("opens the summary's plus button ready for a number with Weight selected", async () => {
  vi.stubGlobal("sessionStorage", window.sessionStorage);
  route.path = "/health";
  const ui = await healthUi("https://opening-plus.test/");
  session.state = { status: "ready", session: ui.session };
  const view = await mount(h(HealthApp, { children: h("p", null, "The page") }));
  await eventually(() => expect(view.host.textContent).toContain("The page"));
  await click(control("Add measurement", view.host));
  await eventually(() => expect(document.activeElement?.id).toBe("hlt-value"));
  expect(field("Metric").value).toBe("weight");
  await view.unmount();
});

// One at a time, each save had to wait for the one before it.
it("writes the demo's sample side by side", async () => {
  const root = "https://side.test/";
  const pod = createDemoPod({ root });
  let [open, most] = [0, 0];
  await ensureSample({
    mode: "demo",
    webId: `${root}profile#me`,
    displayName: "Alice",
    storageUrl: root,
    fetch: async (input, init) => {
      most = Math.max(most, ++open);
      try {
        return await pod.fetch(input, init);
      } finally {
        open--;
      }
    },
    subscribe: pod.subscribe,
    reset: async () => {},
  });
  expect(most).toBeGreaterThan(20);
});
