// AUTHORED-BY Codex GPT-6
import "./drive-ui-dom";
import { serializeBookmark } from "@jeswr/solid-bookmark";
import { expect, it, vi } from "vitest";
import { createSolidDriveClient, type DriveItem } from "../src/apps/drive/lib/client/client";
import { foreignPlaced } from "../src/apps/drive/lib/documents/shortcuts";
import { useTitledItems } from "../src/apps/drive/state/documents";
import { driveRules } from "../src/apps/drive/state/rules";
import { DriveUiProvider, useDriveActions } from "../src/apps/drive/state/ui";
import { encodeRef } from "../src/lib/refs";
import { act, h, mount } from "./drive-ui-dom";

const push = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ usePathname: () => "/drive/my", useRouter: () => ({ push }) }));
vi.mock("../src/apps/drive/state/drive-context", () => ({ useDrive: () => drive }));

const owner = "https://pod.example/lee/";
const folder = `${owner}drive/Family/`;
const session = {
  mode: "solid" as const,
  webId: "https://pod.example/jo/profile/card#me",
  storageUrl: "https://pod.example/jo/",
};
const bodies = new Map<string, string>();
const fetch = vi.fn<typeof globalThis.fetch>(async (input) => {
  const url = input instanceof Request ? input.url : String(input);
  const body = bodies.get(url);
  return body
    ? new Response(body, { headers: { "content-type": "text/turtle" } })
    : new Response(null, { status: 403 });
});
const client = createSolidDriveClient({
  storageUrl: folder,
  webId: session.webId,
  fetch,
  provision: false,
});
const drive = { session, client, prefs: { starred: [] }, invalidate: vi.fn() };
async function shortcut(url: string, name: string): Promise<DriveItem> {
  const file = `${folder}${name}.shortcut.ttl`;
  bodies.set(file, await serializeBookmark(file, { url, title: `A ${name}`, created: new Date() }));
  return { url: file, kind: "file", name: `${name}.shortcut.ttl` };
}

it("reads only the pointers and opens each document through Drive's foreign page", async () => {
  const targets = ["docs/trip.ttl", "slides/talk.ttl", "notes/plan.ttl", "sheets/budget/"].map(
    (path) => owner + path,
  );
  const apps = ["docs", "slides", "notes", "sheets"];
  const items = await Promise.all(targets.map((target, i) => shortcut(target, apps[i] as string)));
  let rows: readonly DriveItem[] = [];
  let actions!: ReturnType<typeof useDriveActions>;
  function Probe() {
    actions = useDriveActions();
    rows = useTitledItems(items, folder) ?? [];
    return null;
  }
  const { unmount } = await mount(h(DriveUiProvider, null, h(Probe)));
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 10));
  });
  expect(rows.map((row) => row.app)).toEqual(apps);
  expect(rows.map((row) => row.name)).toEqual(apps.map((app) => `A ${app}`));
  expect(rows.map((row) => row.target)).toEqual(targets);
  const rules = driveRules(session);
  for (const row of rows) {
    expect(rules.canRename(row)).toBe(false);
    expect(rules.canShare(row)).toBe(false);
    expect(rules.canDelete([row])).toBe(false);
    await act(async () => {
      await actions.unplace([row]);
      actions.open(row);
    });
    expect(push).toHaveBeenLastCalledWith(
      `/drive/${row.app === "sheets" ? "f" : "p"}/${encodeRef(row.target as string)}`,
    );
  }
  expect(fetch.mock.calls.map(([input]) => String(input))).toEqual(items.map((item) => item.url));
  await unmount();
});

it("ignores cross-pod, hidden, nested and malformed targets and files outside this folder", async () => {
  const targets = [
    `${session.storageUrl}docs/secret.ttl`,
    "https://pod.example/other/docs/other.ttl",
    "https://elsewhere.example/docs/a.ttl",
    "https://pod.example/docs/a.ttl",
    `${owner}docs/trip/updates/x.ttl`,
    `${owner}notes/.trash/a.ttl`,
    `${owner}docs/x%2Fa.ttl`,
    `${owner}sheets/a/parts/`,
    `${owner}drive/secret.ttl`,
    `${owner}docs/a.ttl?x=1`,
    `${owner}docs/a.ttl#it`,
  ];
  const items = await Promise.all(targets.map((url, i) => shortcut(url, `bad-${i}`)));
  const outside: DriveItem = { url: `${owner}drive/else.shortcut.ttl`, name: "else", kind: "file" };
  const unreadable = { ...outside, url: `${folder}unread.shortcut.ttl` };
  fetch.mockClear();
  const result = await foreignPlaced(client, [...items, outside, unreadable], session);
  expect(result.documents.size).toBe(0);
  expect(result.unread.has(unreadable.url)).toBe(true);
  expect(fetch.mock.calls.map(([input]) => String(input))).toEqual(
    [...items, unreadable].map((item) => item.url),
  );
});
