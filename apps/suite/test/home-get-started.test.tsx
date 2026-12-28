// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
// Home's first steps: on a pod with nothing of the person's in it, until they dismiss them.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  cleanup,
  configure,
  fireEvent,
  render,
  screen,
} from "../../../packages/suite-ui/node_modules/@testing-library/react";

const mocks = vi.hoisted(() => ({ session: undefined as unknown }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/home",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("../src/apps/home/components/home-app", () => ({ useHomeSession: () => mocks.session }));
vi.mock("../src/lib/shared/shared-card", () => ({ SharedCard: () => null }));
vi.mock("../src/components/templates/start-something-new", () => ({
  StartSomethingNew: () => null,
}));

import { GetStarted } from "../src/apps/home/components/get-started";
import { HomePage } from "../src/apps/home/components/home-page";
import { isUntouched } from "../src/apps/home/lib/model/untouched";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { createLinks } from "../src/shell/lib/registry";

const ROOT = "https://new.example/";
const account = { webId: `${ROOT}profile/card#me`, storageUrl: ROOT };

configure({ asyncUtilTimeout: 15_000 });
beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({ matches: false, addEventListener() {}, removeEventListener() {} })),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function openHome(more: Record<string, string> = {}) {
  const pod = createDemoPod({ root: ROOT, seed: [] });
  const files = {
    "profile/card": '<#me> <http://xmlns.com/foaf/0.1/name> "Nia".',
    "settings/prefs.ttl": "<> a <http://www.w3.org/ns/pim/space#ConfigurationFile>.",
    ...more,
  };
  for (const [path, body] of Object.entries(files))
    await pod.fetch(ROOT + path, {
      method: "PUT",
      headers: { "content-type": "text/turtle" },
      body,
    });
  mocks.session = {
    mode: "solid" as const,
    displayName: "Nia",
    ...account,
    fetch: vi.fn(pod.fetch),
    subscribe: () => () => {},
    reset: async () => {},
  };
  render(<HomePage domain="personal" landing />);
  await screen.findByText("Nothing due today.");
}

it("offers first steps on an untouched pod", async () => {
  await openHome();
  expect(await screen.findByRole("heading", { name: "Get started" })).toBeTruthy();
});

it("offers none once the pod holds something the person made", async () => {
  await openHome({
    "notes/one.ttl":
      '<#it> a <https://schema.org/TextDigitalDocument>; <https://schema.org/name> "One".',
  });
  expect(screen.queryByRole("heading", { name: "Get started" })).toBeNull();
});

it("offers none to someone whose files Home doesn't list", async () => {
  // A folder of the person's own, and a picture inside a folder in Drive.
  await openHome({ "drive/Holiday/beach.txt": "Sand" });
  expect(screen.queryByRole("heading", { name: "Get started" })).toBeNull();
});

it("calls a pod untouched only when it could look, and found nothing", async () => {
  const check = async (paths: string[], broken?: string) => {
    const pod = createDemoPod({ root: ROOT, seed: [] });
    for (const path of ["profile/card", "settings/prefs.ttl", "README", ...paths])
      await pod.fetch(ROOT + path, {
        method: "PUT",
        headers: { "content-type": "text/plain" },
        body: "x",
      });
    const fetch: typeof globalThis.fetch = async (input, init) =>
      String(input) === `${ROOT}${broken}`
        ? new Response(null, { status: 403 })
        : pod.fetch(input, init);
    return isUntouched(fetch, ROOT, account.webId);
  };
  expect(await check([])).toBe(true);
  // Settings, messages from others and hidden files are none of the person's own.
  expect(await check(["settings/more/one.txt", "inbox/hello.txt", ".trash/old.txt"])).toBe(true);
  expect(await check(["photo.jpg"])).toBe(false);
  expect(await check(["Work/report.pdf"])).toBe(false);
  expect(await check(["drive/Work/report.pdf"])).toBe(false);
  expect(await check(["profile/me.jpg"])).toBe(false);
  expect(await check([], "")).toBe(false);
  expect(await check([], "profile/")).toBe(false);
});

it("stays dismissed for that account only", () => {
  const view = render(<GetStarted account={account} />);
  fireEvent.click(screen.getByRole("button", { name: "Dismiss Get started" }));
  expect(screen.queryByText("Get started")).toBeNull();
  view.unmount();
  render(<GetStarted account={account} />);
  expect(screen.queryByText("Get started")).toBeNull();
  cleanup();
  render(<GetStarted account={{ ...account, webId: `${ROOT}other#me` }} />);
  expect(screen.getByText("Get started")).toBeTruthy();
});

it("goes where the suite itself makes a document and uploads a file", () => {
  render(<GetStarted account={account} />);
  const hrefs = screen.getAllByRole("link").map((link) => link.getAttribute("href"));
  const known = ["docs.new", "drive.upload"].map(
    (id) => createLinks.find((link) => link.id === id)?.href,
  );
  expect(hrefs).toEqual([...known, "/connect"]);
});

it("can be dismissed for this visit when browser storage is blocked", () => {
  vi.stubGlobal("localStorage", {
    getItem: () => {
      throw new Error("Blocked");
    },
    setItem: () => {
      throw new Error("Blocked");
    },
  });
  render(<GetStarted account={account} />);
  fireEvent.click(screen.getByRole("button", { name: "Dismiss Get started" }));
  expect(screen.queryByText("Get started")).toBeNull();
});
