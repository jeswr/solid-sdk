// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.6
import { readFileSync } from "node:fs";
import type { ReactNode } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { act, click, h, mount } from "./drive-ui-dom";

const mocks = vi.hoisted(() => ({ binding: undefined as unknown }));
vi.mock("next/link", () => ({
  default: ({ children, ...props }: { children: ReactNode }) => h("a", props, children),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn() }) }));
const session = vi.hoisted(() => ({
  storageUrl: "https://pod.test/",
  webId: "https://pod.test/#me",
  fetch: async () => new Response(null, { status: 404 }),
}));
vi.mock("../src/apps/home/components/home-app", () => ({
  useHomeSession: () => session,
}));
vi.mock("../src/apps/home/state/permissions", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  usePermissions: () => mocks.binding,
}));

import { PermissionAgentPage } from "../src/apps/home/components/permissions/agent-page";
import { PermissionAccessRow } from "../src/apps/home/components/permissions/permission-access";
import { PermissionsPage } from "../src/apps/home/components/permissions/permissions-page";
import type { AgentRow, PermissionLine } from "../src/apps/home/lib/permissions";
import { agentHref } from "../src/apps/home/lib/permissions/view";
import type { PermissionsBinding } from "../src/apps/home/state/permissions";
import { encodeRef } from "../src/lib/refs";
import { OFFLINE_PAGE } from "../src/shell/sync/offline-words";

vi.stubGlobal("HTMLFormElement", window.HTMLFormElement);
vi.stubGlobal("HTMLButtonElement", window.HTMLButtonElement);
const ROOT = "https://pod.test/";
const ROOM = `${ROOT}chat/rooms/team/`;
const place = (url: string, inherited = false): PermissionLine["resources"][number] => ({
  url,
  isContainer: url.endsWith("/"),
  modes: ["read"],
  inherited,
  source: `${url}.acl`,
  node: `${url}.acl#bob`,
  system: "wac",
});
const line = (urls: string[], item?: PermissionLine["item"]): PermissionLine => ({
  key: urls.join(),
  dataType:
    item?.kind === "room" ? { id: "conversations", label: "Chat" } : { id: "docs", label: "Docs" },
  domainId: "documents",
  resources: urls.map((url) => place(url, !!item)),
  role: "viewer",
  modes: ["read"],
  inherited: !!item,
  ...(item ? { item } : {}),
});
const person = (name: string, lines = [line([`${ROOT}drive/a.txt`])]): AgentRow => ({
  key: name,
  id: `https://${name.toLowerCase()}.test/card#me`,
  kind: "person",
  name,
  lines,
});
let state: PermissionsBinding;
const show = (change: Partial<PermissionsBinding>) => {
  state = { ...state, ...change };
  mocks.binding = state;
};
beforeEach(() =>
  show({
    status: "ready",
    rows: [],
    failures: [],
    truncated: false,
    removed: {},
    busy: false,
    online: true,
    clients: {},
    refresh: vi.fn(async () => {}),
    checking: false,
    thorough: false,
    checkRest: vi.fn(async () => {}),
    revoke: vi.fn(async () => {}),
    undo: vi.fn(async () => {}),
    collapse: vi.fn(),
  }),
);
const row = (target: AgentRow) =>
  h(PermissionAccessRow, {
    row: target,
    binding: state,
    storage: ROOT,
    view: "overview" as const,
    technical: false,
  });
const open = async (host: Element) =>
  click(host.querySelector(".su-permission-trigger") as HTMLButtonElement);

it("sends removing someone from a room to Chat, and takes a document away with one switch", async () => {
  const doc = line([`${ROOT}docs/plan.ttl`, `${ROOT}docs/plan/`], {
    kind: "document",
    url: `${ROOT}docs/plan.ttl`,
    name: "Launch plan",
  });
  const room = line([ROOM, `${ROOM}index.ttl`], {
    kind: "room",
    url: ROOM,
    name: "Team chat",
    inChat: true,
  });
  const view = await mount(row(person("Bob", [room, doc])));
  await open(view.host);
  const link = [...view.host.querySelectorAll("a")].find((a) => a.textContent === "Remove in Chat");
  expect(link?.getAttribute("href")).toBe(`/chat/r/${encodeRef(ROOM)}`);
  expect(view.host.textContent).toContain("Team chat");
  const switches = view.host.querySelectorAll<HTMLButtonElement>(
    ".hm-permission-lines [role=switch]",
  );
  expect(switches).toHaveLength(1);
  // The page says "Launch plan", not where its folder got the access from.
  expect(view.host.textContent).not.toContain("Inherited from");
  await click(switches[0] as HTMLButtonElement);
  // At once: there is no folder of other things to ask about.
  expect(document.querySelector('[role="alertdialog"]')).toBeNull();
  expect(state.revoke).toHaveBeenCalledExactlyOnceWith(doc);
});

it("reaches the name before the buttons that act on it", async () => {
  const view = await mount(row(person("Bob")));
  const header = view.host.querySelector(".su-permission-header") as Element;
  const [first] = header.querySelectorAll("a, button");
  expect(first?.textContent).toBe("Bob");
  await view.unmount();
});

it("moves focus to the next card, then to the heading, when Revoke all removes a card", async () => {
  const [a, b, c] = [person("Ada"), person("Bob"), person("Cat")];
  show({ rows: [a, b, c] });
  const view = await mount(h(PermissionsPage));
  const triggers = () => [
    ...view.host.querySelectorAll<HTMLButtonElement>(".su-permission-trigger"),
  ];
  const label = () => document.activeElement?.closest("article")?.getAttribute("aria-label");
  const remove = async (rows: AgentRow[]) => {
    show({ rows });
    await view.render(h(PermissionsPage));
  };
  await act(async () => triggers()[1]?.focus());
  await remove([a, c]);
  expect(label()).toBe("Access for Cat");
  await remove([a]);
  expect(label()).toBe("Access for Ada");
  await remove([]);
  expect(document.activeElement).toBe(view.host.querySelector("h1"));
  // Someone who has moved on is left where they are.
  await remove([a, b]);
  await act(async () => triggers()[0]?.focus());
  const search = view.host.querySelector("input") as HTMLInputElement;
  await act(async () => search.focus());
  await remove([b]);
  expect(document.activeElement).toBe(search);
  await view.unmount();
});

it("moves focus to the heading when a person's own page loses its last access", async () => {
  const bob = person("Bob");
  const page = () =>
    h(PermissionAgentPage, { agentRef: agentHref(bob).split("/").at(-1) as string });
  show({ rows: [bob] });
  const view = await mount(page());
  await act(async () =>
    view.host.querySelector<HTMLButtonElement>(".su-permission-trigger")?.focus(),
  );
  show({ rows: [] });
  await view.render(page());
  expect(document.activeElement).toBe(view.host.querySelector("h1"));
  await view.unmount();
});

it("tells the owner when a server rule leaves everything public, even without a public row", async () => {
  show({ rows: [], openToAll: true });
  const view = await mount(h(PermissionsPage));
  const notice = "Your storage lets anyone read everything in it";
  expect(view.host.querySelector('[role="status"].hm-permission-notice')?.textContent).toContain(
    notice,
  );
  expect(view.host.textContent).not.toContain("Only you");
  show({ openToAll: false });
  await view.render(h(PermissionsPage));
  expect(view.host.textContent).not.toContain(notice);
  await view.unmount();
});

it("reopens only the chosen person's new details after reloading the list", async () => {
  const account = session.webId;
  show({ rows: [person("Bob")] });
  const view = await mount(h(PermissionsPage));
  const render = async (change: Partial<PermissionsBinding>) => {
    show(change);
    await view.render(h(PermissionsPage));
  };
  const expanded = () =>
    [...view.host.querySelectorAll(".su-permission-trigger")].map((button) =>
      button.getAttribute("aria-expanded"),
    );
  try {
    await open(view.host);
    expect(expanded()).toEqual(["true"]);
    await render({ status: "loading", rows: [] });
    expect(expanded()).toEqual([]);
    const rows = [
      person("Alice", [line([`${ROOT}drive/notes.txt`])]),
      person("Bob", [line([`${ROOT}drive/b.txt`])]),
    ];
    await render({ status: "ready", rows });
    expect(expanded()).toEqual(["false", "true"]);
    expect(view.host.textContent).toContain("b.txt");
    expect(view.host.textContent).not.toContain("a.txt");
    await render({ status: "error", rows: [] });
    expect(expanded()).toEqual([]);
    await render({ status: "ready", rows: [person("Bob")] });
    expect(expanded()).toEqual(["true"]);
    await open(view.host);
    expect(state.collapse).toHaveBeenCalledWith("Bob");
    await render({ rows: [] });
    await render({ rows: [person("Bob")] });
    expect(expanded()).toEqual(["false"]);
    await open(view.host);
    session.webId = "https://another.test/card#me";
    await render({ rows: [person("Bob")] });
    expect(expanded()).toEqual(["false"]);
  } finally {
    session.webId = account;
    await view.unmount();
  }
});

it("speaks of saved copies only when it shows some", async () => {
  show({ online: false, status: "error" });
  const empty = await mount(h(PermissionsPage));
  expect(empty.host.textContent).toContain("You're offline.");
  expect(empty.host.textContent).toContain(OFFLINE_PAGE);
  expect(empty.host.textContent).not.toContain("saved copies");
  expect(empty.host.textContent).not.toContain("Can't reach your storage");
  await empty.unmount();
  show({ status: "ready", rows: [person("Bob")] });
  const copies = await mount(h(PermissionsPage));
  expect(copies.host.textContent).toContain(
    "You're offline. Showing saved copies. Reconnect to change access.",
  );
  await copies.unmount();
  show({ status: "error", rows: [], online: true });
  const online = await mount(h(PermissionsPage));
  expect(online.host.textContent).not.toContain("You're offline");
  expect(online.host.textContent).not.toContain(OFFLINE_PAGE);
  await online.unmount();
});

it("keeps the hidden words of scrolled-out categories from widening Home on a phone", () => {
  const css = readFileSync("src/apps/home/components/home.css", "utf8");
  expect(css).toMatch(/\.hm-domain-row \{[^}]*position: relative;[^}]*overflow-x: auto/);
});

it("writes a notice in the ordinary text colour, on a pale ground", () => {
  const css = readFileSync("src/apps/home/components/permissions/permissions.css", "utf8");
  const [, notice = ""] = /\n\.hm-permission-notice \{([^}]*)\}/.exec(css) ?? [];
  expect(notice).toMatch(/background: color-mix\([^;]*var\(--warning\) 14%/);
  expect(notice).toMatch(/color: var\(--foreground\)/);
});
