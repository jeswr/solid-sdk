// AUTHORED-BY Claude Opus 5.5
// sst-f6fc (Drive part) and sst-gjv: the details pane follows Settings › Advanced display
// preferences, and its Share button needs a connection.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { DriveItem } from "../src/apps/drive/lib/client/client";
import type { PodSession } from "../src/lib/session/pod-session";
import { act, click, h, mount } from "./drive-ui-dom";

const mocks = vi.hoisted(() => ({
  display: { technicalDetails: false, accountIds: false },
  client: { list: vi.fn(async () => []), stat: vi.fn() },
}));
vi.mock("../src/apps/drive/lib/client/client", async (original) => ({
  ...(await original<typeof import("../src/apps/drive/lib/client/client")>()),
  createSolidDriveClient: () => mocks.client,
}));
vi.mock("../src/apps/docs/lib/model/type-index", () => ({
  discoverProfileRegistrations: vi.fn(async () => []),
  ensureTypeRegistrations: vi.fn(),
}));
vi.mock("@/lib/refs", async () => import("../src/lib/refs"));
vi.mock("@/shell/settings/display", () => ({ useDisplayPreferences: () => mocks.display }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/drive/my",
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

import { DetailsPane } from "../src/apps/drive/components/details";
import { DriveProvider } from "../src/apps/drive/state/drive-context";
import { DriveUiProvider } from "../src/apps/drive/state/ui";

const ROOT = "https://pod.example/alice/";
const own: DriveItem = {
  url: `${ROOT}drive/own.txt`,
  name: "Own file",
  kind: "file",
  contentType: "text/plain",
  modified: new Date(),
};
const session: PodSession = {
  mode: "demo",
  webId: `${ROOT}profile/card#me`,
  storageUrl: ROOT,
  displayName: "Alice",
  fetch: vi.fn(async () => new Response(null, { status: 404 })),
  subscribe: () => () => {},
  reset: vi.fn(),
};
const details = () =>
  h(DriveProvider, {
    session,
    children: h(DriveUiProvider, null, h(DetailsPane, { items: [own], onClose: vi.fn() })),
  });
const fact = (host: Element, label: string) =>
  [...host.querySelectorAll("dt")].find((dt) => dt.textContent === label)?.nextElementSibling
    ?.textContent;
const button = (host: Element, text: string) =>
  [...host.querySelectorAll("button")].find((node) => node.textContent === text);

beforeEach(() => {
  mocks.client.stat.mockResolvedValue(own);
});
afterEach(() => {
  mocks.display = { technicalDetails: false, accountIds: false };
  Reflect.deleteProperty(navigator, "onLine");
  vi.clearAllMocks();
  localStorage.clear();
});

it("keeps technical details closed by default and opens them with the Advanced setting", async () => {
  const view = await mount(details());
  expect(fact(view.host, "Owner Account ID")).toBeUndefined();
  expect(view.host.querySelector(".drv-account-id")).toBeNull();
  await view.unmount();

  mocks.display = { technicalDetails: true, accountIds: false };
  const shown = await mount(details());
  expect(fact(shown.host, "Owner Account ID")).toBe(session.webId);
  await click(button(shown.host, "Hide technical details") as Element);
  expect(fact(shown.host, "Owner Account ID")).toBeUndefined();
  await click(button(shown.host, "Show technical details") as Element);
  expect(fact(shown.host, "Owner Account ID")).toBe(session.webId);
});

it("shows the owner's Account ID under Owner with Show Account IDs, unless technical details do", async () => {
  mocks.display = { technicalDetails: false, accountIds: true };
  const view = await mount(details());
  expect(fact(view.host, "Owner")).toBe(`You${session.webId}`);
  await click(button(view.host, "Show technical details") as Element);
  expect(fact(view.host, "Owner")).toBe("You");
});

it("disables Share while offline with the reconnect reason", async () => {
  const view = await mount(details());
  expect((button(view.host, "Share") as HTMLButtonElement).disabled).toBe(false);
  Object.defineProperty(navigator, "onLine", { configurable: true, get: () => false });
  await act(async () => window.dispatchEvent(new Event("offline")));
  expect((button(view.host, "Share") as HTMLButtonElement).disabled).toBe(true);
  expect(
    view.host.querySelector('[aria-label="You\'re offline. This needs a connection."]'),
  ).not.toBeNull();
});
