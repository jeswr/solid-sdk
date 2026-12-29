// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
import { readFileSync } from "node:fs";
import { type ReactNode, useState } from "react";
import { expect, it, vi } from "vitest";
import { act, click, h, key, mount } from "./drive-ui-dom";

vi.mock("next/link", () => ({
  default: ({
    href,
    children,
    className,
  }: {
    href: string;
    children: ReactNode;
    className?: string;
  }) => h("a", { href, className }, children),
}));

import { ClientCard } from "../src/apps/home/components/permissions/agent-page";
import { PermissionAccessRow } from "../src/apps/home/components/permissions/permission-access";
import {
  PermissionNotices,
  RequestsLink,
} from "../src/apps/home/components/permissions/permissions-page";
import {
  type AgentRow,
  aggregateHoldings,
  type GrantRecord,
  type WalkedAccess,
} from "../src/apps/home/lib/permissions";
import { LwsExpiryChangeError } from "../src/apps/home/lib/permissions/lws";
import type { PermissionsBinding } from "../src/apps/home/state/permissions";
import { DEMO_ROOT } from "../src/lib/demo-pod/constants";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import {
  DEMO_APP_CLIENT_ID,
  DEMO_APP_LOGO,
  seedPermissionApp,
} from "../src/lib/demo-pod/seed-permission-app";
import { encodeRef } from "../src/lib/refs";

vi.mock("../src/apps/home/components/home-app", () => ({
  useHomeSession: () => ({ storageUrl: "https://pod.test/" }),
}));
vi.stubGlobal("HTMLFormElement", window.HTMLFormElement);

const row: AgentRow = {
  key: "bob",
  id: "https://bob.test/card#me",
  kind: "person",
  name: "Bob",
  lines: [
    {
      key: "files",
      dataType: { id: "files", label: "Files" },
      domainId: "documents",
      resources: [
        {
          url: "https://pod.test/drive/Work/",
          isContainer: true,
          modes: ["read"],
          inherited: false,
          source: "https://pod.test/drive/Work/.acl",
          node: "urn:bob",
          system: "wac",
        },
      ],
      role: "viewer",
      modes: ["read"],
      inherited: false,
    },
  ],
};
function binding(): PermissionsBinding {
  return {
    status: "ready",
    rows: [row],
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
  };
}

it("adapts the real shared row with a native detail link, labelled line, Advanced path and gated grant", async () => {
  const state = binding();
  const view = await mount(
    h(PermissionAccessRow, {
      row,
      binding: state,
      storage: "https://pod.test/",
      view: "advanced",
      technical: false,
    }),
  );
  const article = view.host.querySelector("article");
  expect(article?.getAttribute("aria-label")).toBe("Access for Bob");
  expect(article?.querySelector("a")?.textContent).toBe("Bob");
  const trigger = view.host.querySelector<HTMLButtonElement>(".su-permission-trigger");
  if (!trigger) throw new Error("Missing permission header");
  await click(trigger);
  const region = document.getElementById(trigger.getAttribute("aria-controls") || "");
  expect(region?.hidden).toBe(false);
  const toggle = region?.querySelector<HTMLButtonElement>(".hm-permission-line [role=switch]");
  expect(toggle?.getAttribute("aria-label")).toBe("Files for Bob");
  expect(region?.querySelector("code")?.textContent).toBe("drive/Work/");
  expect(region?.querySelector(".hm-permission-chip")?.textContent).toBe("Read");
  expect(region?.querySelector<HTMLButtonElement>(".hm-permission-path button")?.disabled).toBe(
    true,
  );
  if (!toggle) throw new Error("Missing line toggle");
  await click(toggle);
  expect(state.revoke).toHaveBeenCalledWith(row.lines[0]);
});

it("keeps inherited toggles behind the parent-name confirmation and restores keyboard focus", async () => {
  const state = binding();
  const inherited = {
    ...row,
    lines: row.lines.map((line) => ({
      ...line,
      inherited: true,
      resources: line.resources.map((r) => ({
        ...r,
        inherited: true,
        inheritedFrom: "https://pod.test/drive/Work/",
      })),
    })),
  };
  const view = await mount(
    h(PermissionAccessRow, {
      row: inherited,
      binding: state,
      storage: "https://pod.test/",
      view: "overview",
      technical: false,
      alwaysExpanded: true,
    }),
  );
  const toggle = view.host.querySelector<HTMLButtonElement>(".hm-permission-line [role=switch]");
  if (!toggle) throw new Error("Missing line toggle");
  await click(toggle);
  expect(state.revoke).not.toHaveBeenCalled();
  const dialog = document.querySelector('[role="alertdialog"]');
  expect(dialog?.textContent).toContain("This changes access for everything in Work");
  const confirm = [...(dialog?.querySelectorAll("button") || [])].find(
    (button) => button.textContent === "Remove access",
  );
  if (!confirm) throw new Error("Missing inherited confirmation");
  await click(confirm);
  expect(state.revoke).toHaveBeenCalledWith(inherited.lines[0]);
});

it("asks before an album is closed, because photos shared on their own go with it", async () => {
  const state = binding();
  const [files] = row.lines;
  const [place] = files?.resources ?? [];
  if (!files || !place) throw new Error("Missing line");
  const at = (path: string) => ({ ...place, url: `https://pod.test/${path}`, isContainer: false });
  const url = "https://pod.test/photos/albums/trip.ttl";
  const line = {
    ...files,
    resources: [at("photos/albums/trip.ttl"), at("photos/items/a.ttl")],
    item: { kind: "album" as const, url, name: "Trip" },
  };
  const view = await mount(
    h(PermissionAccessRow, {
      row: { ...row, lines: [line] },
      binding: state,
      storage: "https://pod.test/",
      view: "overview",
      technical: false,
      alwaysExpanded: true,
    }),
  );
  await click(
    view.host.querySelector(".hm-permission-line [role=switch]") as unknown as HTMLButtonElement,
  );
  expect(state.revoke).not.toHaveBeenCalled();
  const dialog = document.querySelector('[role="alertdialog"]');
  expect(dialog?.textContent).toContain("Remove access to Trip?");
  expect(dialog?.textContent).toContain(
    "Photos in this album that you also shared on their own are included.",
  );
  await click(
    [...(dialog?.querySelectorAll("button") ?? [])].find(
      (button) => button.textContent === "Remove access",
    ) as HTMLButtonElement,
  );
  expect(state.revoke).toHaveBeenCalledWith(line);
});

it.each([
  false,
  true,
])("labels separate folder scopes and confirms changes to members in the list/detail renderer (expanded=%s)", async (alwaysExpanded) => {
  const folder = "https://pod.test/drive/Work/";
  const own: WalkedAccess = {
    url: folder,
    isContainer: true,
    inherited: false,
    system: "wac",
    policy: {
      denials: [],
      grants: [
        {
          who: [[{ kind: "agent", webId: row.id }]],
          except: [],
          modes: new Set(["read"]),
          appliesTo: "resource",
          source: { url: `${folder}.acl`, node: "own" },
        },
        {
          who: [[{ kind: "agent", webId: row.id }]],
          except: [],
          modes: new Set(["write"]),
          appliesTo: "members",
          source: { url: `${folder}.acl`, node: "members" },
        },
      ],
    },
  };
  for (const shape of [
    "split",
    "merged",
    "file",
    "ancestor",
    "purpose",
    "expiry",
    "conditions",
  ] as const) {
    const separateMetadata = ["purpose", "expiry", "conditions"].includes(shape);
    const nodes: WalkedAccess[] =
      shape === "ancestor"
        ? [
            {
              ...own,
              inherited: true,
              inheritedFrom: "https://pod.test/drive/",
              policy: {
                denials: [],
                grants: [own.policy.grants[1] as WalkedAccess["policy"]["grants"][number]],
              },
            },
          ]
        : [
            {
              ...own,
              url: shape === "file" ? `${folder}report.pdf` : folder,
              isContainer: shape !== "file",
              policy: {
                denials: [],
                grants:
                  shape === "split" || separateMetadata
                    ? own.policy.grants.map((grant, index) =>
                        separateMetadata && index === 1
                          ? {
                              ...grant,
                              modes: new Set(["read"] as const),
                              ...(shape === "conditions"
                                ? {
                                    who: grant.who.map((clause) => [
                                      ...clause,
                                      { kind: "origin" as const, origin: "https://app.test" },
                                    ]),
                                  }
                                : {}),
                            }
                          : grant,
                      )
                    : [
                        {
                          ...(own.policy.grants[0] as WalkedAccess["policy"]["grants"][number]),
                          appliesTo: shape === "file" ? "resource" : "both",
                        },
                      ],
              },
            },
          ];
    const holding = aggregateHoldings(nodes, {
      webId: "https://pod.test/profile#me",
      classify: () => undefined,
      records: new Map<string, GrantRecord>([
        [
          "members",
          shape === "purpose"
            ? { purpose: { label: "Preview" } }
            : shape === "expiry"
              ? { expiresAt: "2030-01-01" }
              : {},
        ],
      ]),
    }).rows.find((holding) => holding.id === row.id);
    if (!holding) throw new Error("Missing scoped holding");
    const person = {
      ...holding,
      name: "Bob",
    };
    const state = binding();
    const view = await mount(
      h(PermissionAccessRow, {
        row: person,
        binding: state,
        storage: "https://pod.test/",
        view: "overview",
        technical: false,
        alwaysExpanded,
      }),
    );
    if (!alwaysExpanded) {
      const trigger = view.host.querySelector<HTMLButtonElement>(".su-permission-trigger");
      if (!trigger) throw new Error("Missing scope header");
      await click(trigger);
    }
    const lines = view.host.querySelector(".hm-permission-lines");
    if (!lines) throw new Error("Missing scoped lines");
    if (separateMetadata) {
      expect(person.lines).toHaveLength(2);
      expect(person.lines.map((line) => line.modes)).toEqual([["read"], ["read"]]);
    }
    // Each scope names its folder (#521 F1), and an unmerged folder-only line is labelled (F2).
    expect(lines?.textContent?.includes("The Work folder itself")).toBe(
      shape === "split" || separateMetadata,
    );
    expect(lines?.textContent?.includes("Everything in Work")).toBe(
      shape === "split" || separateMetadata,
    );
    expect(lines?.textContent).not.toContain("Everything in it");
    expect(lines?.textContent?.includes("Inherited from")).toBe(shape === "ancestor");
    if (shape === "split") {
      expect(
        [...lines.querySelectorAll("[role=switch]")].map((toggle) =>
          toggle.getAttribute("aria-label"),
        ),
      ).toEqual(["Files · The Work folder itself for Bob", "Files · Everything in Work for Bob"]);
      const toggles = [...lines.querySelectorAll<HTMLButtonElement>("[role=switch]")];
      const folderToggle = toggles[0];
      const membersToggle = toggles[1];
      if (!folderToggle || !membersToggle) throw new Error("Missing split scope toggles");
      await click(folderToggle);
      expect(state.revoke).toHaveBeenCalledExactlyOnceWith(person.lines[0]);
      expect(document.querySelector('[role="alertdialog"]')).toBeNull();
      await click(membersToggle);
      expect(state.revoke).toHaveBeenCalledTimes(1);
      const dialog = document.querySelector('[role="alertdialog"]');
      expect(dialog?.textContent).toContain("This changes access for everything in Work");
      const confirm = [...(dialog?.querySelectorAll("button") || [])].find(
        (button) => button.textContent === "Remove access",
      );
      if (!confirm) throw new Error("Missing members confirmation");
      await click(confirm);
      expect(state.revoke).toHaveBeenLastCalledWith(person.lines[1]);
    }
    if (shape === "merged") {
      const toggle = lines.querySelector<HTMLButtonElement>("[role=switch]");
      if (!toggle) throw new Error("Missing merged toggle");
      await click(toggle);
      expect(state.revoke).not.toHaveBeenCalled();
      const dialog = document.querySelector('[role="alertdialog"]');
      expect(dialog?.textContent).toContain("This changes access for everything in Work");
      const confirm = [...(dialog?.querySelectorAll("button") || [])].find(
        (button) => button.textContent === "Remove access",
      );
      if (!confirm) throw new Error("Missing merged confirmation");
      await click(confirm);
      expect(state.revoke).toHaveBeenCalledExactlyOnceWith(person.lines[0]);
      const merged = person.lines[0];
      if (!merged) throw new Error("Missing merged line");
      await view.render(
        h(PermissionAccessRow, {
          row: person,
          binding: {
            ...state,
            removed: { [merged.key]: { row: person, line: merged, token: "merged" } },
          },
          storage: "https://pod.test/",
          view: "advanced",
          technical: false,
          alwaysExpanded: true,
        }),
      );
      const paths = [...view.host.querySelectorAll(".hm-permission-path")];
      expect(paths.map((path) => path.querySelector("span")?.textContent)).toEqual([
        "This folder",
        "Everything in it",
      ]);
      expect(paths.map((path) => path.querySelector("code")?.textContent)).toEqual([
        "drive/Work/",
        "drive/Work/",
      ]);
      expect(view.host.querySelector('[role="status"]')?.textContent).toContain(
        "Bob will lose access to your Files (Work)",
      );
      const undo = [...view.host.querySelectorAll("button")].find(
        (button) => button.textContent === "Undo",
      );
      if (!undo) throw new Error("Missing merged Undo");
      await click(undo);
      expect(state.undo).toHaveBeenCalledWith("merged");
    }
    await view.unmount();
  }
});

it.each([
  "public",
  "authenticated",
] as const)("makes both pseudo agents private from the %s row's button and shortcut", async (kind) => {
  const state = binding();
  state.rows = (["public", "authenticated"] as const).map((kind) => ({
    ...row,
    key: kind,
    id: kind,
    kind,
    lines: row.lines.map((line) => ({ ...line, key: kind })),
  }));
  const pseudo = state.rows.find((item) => item.kind === kind) as AgentRow;
  const view = await mount(
    h(PermissionAccessRow, {
      row: pseudo,
      binding: state,
      storage: "https://pod.test/",
      view: "overview",
      technical: false,
      alwaysExpanded: true,
    }),
  );
  const trigger = [...view.host.querySelectorAll("button")].find(
    (button) => button.textContent === "Make private",
  );
  if (!trigger) throw new Error("Missing Make private button");
  for (const shortcut of [false, true]) {
    if (shortcut) await key(trigger, "r");
    else await click(trigger);
    const dialog = document.querySelector('[role="alertdialog"]');
    expect(dialog?.textContent).toContain("Make private?");
    expect(dialog?.textContent).toContain("Remove all public and signed-in access");
    const confirm = [...(dialog?.querySelectorAll("button") || [])].find(
      (button) => button.textContent === "Remove access",
    );
    if (!confirm) throw new Error("Missing Make private confirmation");
    await click(confirm);
    expect(state.revoke).toHaveBeenLastCalledWith("makePrivate");
  }
  expect(state.revoke).toHaveBeenCalledTimes(2);
});

it.each([
  ["button", "at once"],
  ["shortcut", "at once"],
  ["button", "later"],
  ["shortcut", "later"],
] as const)("moves focus to the row's header, not the disabled Revoke all, after confirming by %s (saving %s)", async (via, timing) => {
  const state = binding();
  function Saving() {
    const [busy, setBusy] = useState(false);
    const live: PermissionsBinding = {
      ...state,
      busy,
      // The save state can land with the click or only after the dialog has closed.
      revoke: vi.fn(async () => {
        if (timing === "at once") setBusy(true);
        else setTimeout(() => setBusy(true), 30);
      }),
    };
    return h(PermissionAccessRow, {
      row,
      binding: live,
      storage: "https://pod.test/",
      view: "overview",
      technical: false,
      alwaysExpanded: true,
    });
  }
  const view = await mount(h(Saving));
  const trigger = [...view.host.querySelectorAll("button")].find(
    (button) => button.textContent === "Revoke all",
  ) as HTMLButtonElement;
  const header = view.host.querySelector<HTMLButtonElement>(".su-permission-trigger");
  trigger.focus();
  if (via === "button") await click(trigger);
  else await key(trigger, "r");
  const confirm = [...document.querySelectorAll('[role="alertdialog"] button')].find(
    (button) => button.textContent === "Remove access",
  ) as HTMLButtonElement;
  confirm.focus();
  await click(confirm);
  await act(() => new Promise((resolve) => setTimeout(resolve, 60)));
  expect(document.querySelector('[role="alertdialog"]')).toBeNull();
  expect(trigger.disabled).toBe(true);
  expect(document.activeElement).toBe(header);
});

it("keeps keyboard focus on the switch while saving and returns it there after Undo", async () => {
  const state = binding();
  const props = {
    row,
    storage: "https://pod.test/",
    view: "overview" as const,
    technical: false,
    alwaysExpanded: true,
  };
  const view = await mount(h(PermissionAccessRow, { ...props, binding: state }));
  const toggle = () =>
    view.host.querySelector<HTMLButtonElement>(".hm-permission-line [role=switch]");
  toggle()?.focus();
  await click(toggle() as HTMLButtonElement);
  expect(state.revoke).toHaveBeenCalledTimes(1);
  const line = row.lines[0] as AgentRow["lines"][number];
  // Saving: the switch stays focusable (aria-disabled, not disabled) and ignores input.
  await view.render(
    h(PermissionAccessRow, {
      ...props,
      binding: { ...state, busy: true, removed: { files: { row, line } } },
    }),
  );
  expect(document.activeElement).toBe(toggle());
  expect(toggle()?.disabled).toBe(false);
  expect(toggle()?.getAttribute("aria-disabled")).toBe("true");
  // The focusable controls carry the explanation, so their wrappers add no tab stop.
  const stops = () =>
    [...view.host.querySelectorAll(".hm-permission-hint")].map((hint) =>
      hint.getAttribute("tabindex"),
    );
  expect(stops()).toEqual(["-1", "-1"]);
  const css = readFileSync(
    new URL("../src/apps/home/components/permissions/permissions.css", import.meta.url),
    "utf8",
  );
  expect(css).toMatch(/\.hm-permission-line \[aria-disabled="true"\] \{[^}]*opacity: 0\.5/);
  await click(toggle() as HTMLButtonElement);
  expect(state.revoke).toHaveBeenCalledTimes(1);
  const saved = { ...state, removed: { files: { row, line, token: "t" } } };
  await view.render(h(PermissionAccessRow, { ...props, binding: saved }));
  const undo = [...view.host.querySelectorAll(".hm-permission-line button")].find(
    (b) => b.textContent === "Undo",
  ) as HTMLButtonElement | undefined;
  if (!undo) throw new Error("Missing Undo");
  undo.focus();
  await click(undo);
  expect(state.undo).toHaveBeenCalledWith("t");
  expect(document.activeElement).toBe(toggle());
  // Restored: the consequence block unmounts without dropping focus to the page.
  await view.render(h(PermissionAccessRow, { ...props, binding: state }));
  expect(document.activeElement).toBe(toggle());
  expect(toggle()?.hasAttribute("aria-disabled")).toBe(false);
  // Offline the switch is truly disabled, so its wrapper is the keyboard path to why.
  await view.render(h(PermissionAccessRow, { ...props, binding: { ...state, online: false } }));
  expect(toggle()?.disabled).toBe(true);
  expect(stops()).toEqual(["0", "0"]);
});

it("explains and disables an Undo whose rules were changed elsewhere", async () => {
  const state = binding();
  const line = row.lines[0] as AgentRow["lines"][number];
  const view = await mount(
    h(PermissionAccessRow, {
      row,
      binding: { ...state, removed: { files: { row, line, token: "t", stale: true } } },
      storage: "https://pod.test/",
      view: "overview",
      technical: false,
      alwaysExpanded: true,
    }),
  );
  expect(view.host.querySelector(".hm-permission-line [role=status]")?.textContent).toContain(
    "This access was changed elsewhere, so it can't be restored here",
  );
  expect(
    [...view.host.querySelectorAll(".hm-permission-line button")].some(
      (b) => b.textContent === "Undo",
    ),
  ).toBe(false);
  const toggle = view.host.querySelector<HTMLButtonElement>(".hm-permission-line [role=switch]");
  await click(toggle as HTMLButtonElement);
  expect(state.undo).not.toHaveBeenCalled();
});

it("labels Files relative to a pod mounted below the origin root", async () => {
  const nested: AgentRow = {
    ...row,
    lines: row.lines.map((line) => ({
      ...line,
      dataType: undefined,
      resources: line.resources.map((r) => ({ ...r, url: "https://pod.test/alice/drive/Work/" })),
    })),
  };
  const view = await mount(
    h(PermissionAccessRow, {
      row: nested,
      binding: binding(),
      storage: "https://pod.test/alice/",
      view: "overview",
      technical: false,
      alwaysExpanded: true,
    }),
  );
  expect(
    view.host.querySelector(".hm-permission-line [role=switch]")?.getAttribute("aria-label"),
  ).toBe("Files for Bob");
});

it("puts Requests beside the tabs as a link and counts unchecked items once", async () => {
  const link = await mount(h(RequestsLink, { pending: 2 }));
  const anchor = link.host.querySelector("a");
  expect(anchor?.getAttribute("href")).toBe("/permissions/requests");
  expect(anchor?.textContent).toBe("Requests2 pending");
  expect(anchor?.closest("[role=tablist]")).toBeNull();
  const none = await mount(h(RequestsLink, {}));
  expect(none.host.textContent).toBe("Requests");
  const state = binding();
  state.failures = [
    { url: "https://pod.test/a", reason: "unreadable" },
    { url: "https://pod.test/a", reason: "forbidden" },
  ];
  const notices = await mount(h(PermissionNotices, { binding: state }));
  expect(notices.host.querySelector("[role=status]")?.textContent).toBe(
    "1 item couldn't be checked: a",
  );
  await click(notices.host.querySelector("button") as HTMLButtonElement);
  expect(state.refresh).toHaveBeenCalledOnce();
});

it("checks the rest of a large pod by itself, once, and says so while it does", async () => {
  const early = { ...binding(), truncated: true, unchecked: ["https://pod.test/docs/a/b"] };
  const view = await mount(h(PermissionNotices, { binding: { ...early, checking: true } }));
  expect(early.checkRest).not.toHaveBeenCalled();
  await view.render(h(PermissionNotices, { binding: early }));
  expect(early.checkRest).toHaveBeenCalledOnce();
  const now = { ...early, thorough: true, checking: true };
  await view.render(h(PermissionNotices, { binding: now }));
  expect(view.host.querySelector("[role=status]")?.textContent).toContain("Still checking");
  expect(view.host.querySelector("button")).toBeNull();
  // It went as far as it can go, and must not start over for ever.
  await view.render(h(PermissionNotices, { binding: { ...now, checking: false } }));
  expect(early.checkRest).toHaveBeenCalledOnce();
  await view.unmount();
  for (const state of [{ online: false }, { busy: true }])
    await (await mount(h(PermissionNotices, { binding: { ...early, ...state } }))).unmount();
  expect(early.checkRest).toHaveBeenCalledOnce();
});

it.each([
  { saveData: true },
  { effectiveType: "2g" },
])("leaves checking the rest to the person when the connection asks for little: %o", async (connection) => {
  Object.defineProperty(navigator, "connection", { value: connection, configurable: true });
  const state = { ...binding(), truncated: true };
  const notices = await mount(h(PermissionNotices, { binding: state }));
  Reflect.deleteProperty(navigator, "connection");
  expect(state.checkRest).not.toHaveBeenCalled();
  await click(notices.host.querySelector("button") as HTMLButtonElement);
  expect(state.checkRest).toHaveBeenCalledOnce();
});

it("names what a large pod's check left out and offers to check it", async () => {
  const state = {
    ...binding(),
    truncated: true,
    thorough: true,
    unchecked: ["https://pod.test/docs/a/b"],
  };
  const notices = await mount(h(PermissionNotices, { binding: state }));
  expect(notices.host.querySelector("[role=status]")?.textContent).toContain(
    "Not everything in docs was checked",
  );
  const button = notices.host.querySelector("button") as HTMLButtonElement;
  expect(button.textContent).toBe("Check the rest");
  await click(button);
  expect(state.checkRest).toHaveBeenCalledOnce();
});

it("shows the groups folder's public access as a note, with no switch and nothing to make private", async () => {
  const state = binding();
  const [files] = row.lines;
  if (!files) throw new Error("Missing line");
  const groups = {
    ...files,
    key: "groups",
    dataType: { id: "contacts", label: "Contacts" },
    resources: files.resources.map((r) => ({
      ...r,
      url: "https://pod.test/groups/",
      subject: { kind: "public" as const },
    })),
  };
  const show = (lines: typeof row.lines) =>
    mount(
      h(PermissionAccessRow, {
        row: { key: "public", id: "public", kind: "public", lines },
        binding: state,
        storage: "https://pod.test/",
        view: "overview",
        technical: false,
        alwaysExpanded: true,
      }),
    );
  const makePrivate = (host: HTMLElement) =>
    [...host.querySelectorAll("button")].find((button) => button.textContent === "Make private");
  const both = await show([files, groups]);
  const note = both.host.querySelector(".hm-permission-groups");
  expect(note?.textContent).toBe(
    "Names and members of your groups: public, needed for group sharing. Manage groups",
  );
  expect(note?.querySelector("a")?.getAttribute("href")).toBe("/settings/groups");
  expect(both.host.querySelectorAll(".hm-permission-line")).toHaveLength(1);
  await click(makePrivate(both.host) as HTMLButtonElement);
  expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain(
    "Your groups folder stays public",
  );
  await key(document.activeElement as HTMLElement, "Escape");
  // Whoever can write there can join any group, so that access can be taken away.
  const wider = groups.resources.map((r) => ({ ...r, modes: ["read" as const, "write" as const] }));
  const only = await show([{ ...groups, modes: ["read", "write"], resources: wider }]);
  expect(makePrivate(only.host)?.disabled).toBe(false);
  expect(only.host.querySelector(".hm-permission-groups")).toBeNull();
});

it("says when purposes and end dates were withheld from an unproven records folder", async () => {
  const state = binding();
  state.recordsUntrusted = true;
  const notices = await mount(h(PermissionNotices, { binding: state }));
  expect(notices.host.querySelector("[role=status]")?.textContent).toContain(
    "couldn't be confirmed as private",
  );
});

it("shows Client ID Document links safely and loads a remote logo only after consent", async () => {
  const view = await mount(
    h(ClientCard, {
      metadata: {
        name: "MaraCoach",
        uri: "https://maracoach.example/about",
        policyUri: "https://maracoach.example/privacy",
        tosUri: "https://maracoach.example/terms",
        logoUri: "https://images.example/mara.svg",
      },
    }),
  );
  const links = [...view.host.querySelectorAll("a")];
  expect(links.map((link) => link.textContent)).toEqual([
    "App website",
    "Privacy policy",
    "Terms of service",
  ]);
  expect(links.every((link) => link.rel === "noopener noreferrer")).toBe(true);
  expect(view.host.querySelector("img")).toBeNull();
  const show = [...view.host.querySelectorAll("button")].find(
    (button) => button.textContent === "Show logo",
  );
  if (!show) throw new Error("Missing Show logo");
  await click(show);
  const logo = view.host.querySelector("img");
  expect(logo?.getAttribute("src")).toBe("https://images.example/mara.svg");
  expect(logo?.getAttribute("referrerpolicy")).toBe("no-referrer");
  expect(logo?.getAttribute("alt")).toBe("MaraCoach logo");
  // A document that now names another logo doesn't keep showing the old one (#521 F5).
  await view.render(
    h(ClientCard, { metadata: { name: "MaraCoach", logoUri: "https://images.example/new.svg" } }),
  );
  expect(view.host.querySelector("img")).toBeNull();
  expect(view.host.textContent).toContain("Show logo");
  const empty = await mount(h(ClientCard, { metadata: {} }));
  expect(empty.host.textContent).toContain("This app hasn't provided any details.");
});

it("reports a failed logo load inline and clears the message after a successful retry", async () => {
  vi.stubEnv("NEXT_PUBLIC_DEV_FIXTURES", "1");
  const pod = createDemoPod({ root: DEMO_ROOT });
  const browser = await import("../src/lib/demo-pod/browser");
  const getPod = vi.spyOn(browser, "getDemoPod").mockResolvedValue(pod);
  try {
    const view = await mount(h(ClientCard, { metadata: { logoUri: DEMO_APP_LOGO } }));
    // The live region is there, empty, before any failure, so filling it is announced (#521 F4).
    const status = view.host.querySelector('[role="status"]');
    expect(status?.textContent).toBe("");
    const show = [...view.host.querySelectorAll("button")].find(
      (button) => button.textContent === "Show logo",
    );
    if (!show) throw new Error("Missing Show logo");
    await click(show);
    expect(view.host.querySelector("img")).toBeNull();
    expect(view.host.querySelector('[role="status"]')?.textContent).toBe("Couldn't load the logo");
    const logoFile = seedPermissionApp(0).find((file) => file.path.endsWith("logo.svg"));
    if (!logoFile || typeof logoFile.body !== "string") throw new Error("Missing SVG logo seed");
    await pod.fetch(DEMO_APP_LOGO, {
      method: "PUT",
      headers: { "content-type": "image/svg+xml; charset=utf-8" },
      body: logoFile.body,
    });
    expect(view.host.querySelector('[role="status"]')).toBe(status);
    await click(show);
    expect(view.host.querySelector('[role="status"]')).toBe(status);
    expect(status?.textContent).toBe("");
    expect(view.host.querySelector("img")?.getAttribute("alt")).toBe("App logo");
  } finally {
    getPod.mockRestore();
    vi.unstubAllEnvs();
  }
});

it("shows the seeded app's resolved name and loads its demo logo only after Show logo", async () => {
  vi.stubEnv("NEXT_PUBLIC_DEV_FIXTURES", "1");
  const pod = createDemoPod({ root: DEMO_ROOT, seed: seedPermissionApp(0) });
  const fetch = vi.spyOn(pod, "fetch");
  const browser = await import("../src/lib/demo-pod/browser");
  const getPod = vi.spyOn(browser, "getDemoPod").mockResolvedValue(pod);
  try {
    const { resolveClientName } = await import("../src/apps/home/lib/permissions/client");
    const metadata = await resolveClientName(DEMO_APP_CLIENT_ID);
    expect(metadata.name).toBe("NoteNest");
    expect(metadata.logoUri).toBe(DEMO_APP_LOGO);
    const view = await mount(h(ClientCard, { metadata }));
    expect(view.host.textContent).toContain("NoteNest");
    expect(view.host.querySelector("img")).toBeNull();
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([DEMO_APP_CLIENT_ID]);
    const show = [...view.host.querySelectorAll("button")].find(
      (button) => button.textContent === "Show logo",
    );
    if (!show) throw new Error("Missing demo Show logo");
    await click(show);
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([DEMO_APP_CLIENT_ID, DEMO_APP_LOGO]);
    expect(view.host.querySelector("img")?.getAttribute("alt")).toBe("NoteNest logo");
    expect(view.host.querySelector("img")?.getAttribute("src")).toMatch(/^data:image\/svg\+xml/);
  } finally {
    getPod.mockRestore();
    vi.unstubAllEnvs();
  }
});

function lineText(host: HTMLElement): string {
  return host.querySelector(".hm-permission-line-main p")?.textContent ?? "";
}
const dated = {
  ...row,
  lines: row.lines.map((line) => ({
    ...line,
    expiresAt: "2027-01-02T00:00:00.000Z",
    purpose: { label: "Team backups" },
  })),
};

it("labels lines from the grant record while support is unknown, with no Change duration", async () => {
  const view = await mount(
    h(PermissionAccessRow, {
      row: dated,
      binding: binding(),
      storage: "https://pod.test/",
      view: "overview",
      technical: false,
      alwaysExpanded: true,
    }),
  );
  expect(lineText(view.host)).toBe("Files → Team backups · Until Jan 2, 2027");
  expect(view.host.textContent).not.toContain("Change duration");
});

it("honours known-false grantPurpose and grantExpiry and explains a disabled Change duration", async () => {
  const view = await mount(
    h(PermissionAccessRow, {
      row: dated,
      binding: { ...binding(), caps: { grantExpiry: false, grantPurpose: false } },
      storage: "https://pod.test/",
      view: "overview",
      technical: false,
      alwaysExpanded: true,
    }),
  );
  expect(lineText(view.host)).toBe("Files · Until revoked");
  const change = view.host.querySelector<HTMLButtonElement>(
    '[aria-label="Change duration of Files for Bob"]',
  );
  expect(change?.disabled).toBe(true);
  expect(
    view.host.querySelector('[aria-label="Expiring access isn\'t available on this storage"]'),
  ).not.toBeNull();
});

// Three shared folders used to be three identical "Files" lines with identical switches.
it("names the shared folder on each line, and in the control names when a type repeats", async () => {
  const [first] = row.lines;
  if (!first) throw new Error("Missing line");
  const [place] = first.resources;
  if (!place) throw new Error("Missing resource");
  const other = {
    ...first,
    key: "lisbon",
    resources: [{ ...place, url: "https://pod.test/drive/Lisbon/" }],
  };
  const view = await mount(
    h(PermissionAccessRow, {
      row: { ...row, lines: [first, other] },
      binding: binding(),
      storage: "https://pod.test/",
      view: "overview",
      technical: false,
      alwaysExpanded: true,
    }),
  );
  expect(
    [...view.host.querySelectorAll(".hm-permission-places")].map((node) => node.textContent),
  ).toEqual(["Work", "Lisbon"]);
  expect(
    [...view.host.querySelectorAll(".hm-permission-places a")].map((node) =>
      node.getAttribute("href"),
    ),
  ).toEqual(
    ["Work", "Lisbon"].map(
      (folder) => `/drive/f/${encodeRef(`https://pod.test/drive/${folder}/`)}`,
    ),
  );
  expect(
    [...view.host.querySelectorAll('.hm-permission-lines [role="switch"]')].map((node) =>
      node.getAttribute("aria-label"),
    ),
  ).toEqual(["Files · Work for Bob", "Files · Lisbon for Bob"]);
});

it("opens shared items in the suite, including several on a line, only inside this storage", async () => {
  const [first] = row.lines;
  const [place] = first?.resources ?? [];
  if (!first || !place) throw new Error("Missing place");
  const storage = "https://pod.test/alice/";
  const plan = `${storage}docs/plan.ttl`;
  const resource = (url: string) => ({ ...place, url, isContainer: false });
  const view = await mount(
    h(PermissionAccessRow, {
      row: {
        ...row,
        lines: [
          { ...first, resources: [resource(plan)] },
          {
            ...first,
            key: "both",
            resources: [resource(`${storage}drive/start.txt`), resource(`${storage}drive/end.txt`)],
          },
          {
            ...first,
            key: "elsewhere",
            resources: [resource("https://pod.test/alice-two/private.ttl")],
          },
        ],
      },
      binding: binding(),
      storage,
      view: "overview",
      technical: false,
      alwaysExpanded: true,
    }),
  );
  const links = [...view.host.querySelectorAll(".hm-permission-lines a")];
  expect(links.map((a) => a.getAttribute("href"))).toEqual([
    `/docs/d/${encodeRef(plan)}`,
    `/drive/p/${encodeRef(`${storage}drive/start.txt`)}`,
    `/drive/p/${encodeRef(`${storage}drive/end.txt`)}`,
  ]);
  expect(links.map((a) => a.textContent)).toEqual(["plan", "start.txt", "end.txt"]);
});

it("changes a line's duration through the binding when expiry is supported", async () => {
  const state = binding();
  const changeDuration = vi.fn(async () => {});
  const view = await mount(
    h(PermissionAccessRow, {
      row: dated,
      binding: { ...state, caps: { grantExpiry: true }, changeDuration },
      storage: "https://pod.test/",
      view: "overview",
      technical: false,
      alwaysExpanded: true,
    }),
  );
  const change = view.host.querySelector<HTMLButtonElement>(
    '[aria-label="Change duration of Files for Bob"]',
  );
  if (!change) throw new Error("Missing Change duration");
  expect(change.disabled).toBe(false);
  await click(change);
  const dialog = document.querySelector('[role="dialog"]') as HTMLElement;
  expect(dialog.textContent).toContain("How long can Bob use your Files?");
  expect(dialog.textContent).toContain("Now: Until Jan 2, 2027");
  const revoked = [...dialog.querySelectorAll<HTMLButtonElement>("[role=radio]")].find(
    (item) => item.textContent === "Until revoked",
  );
  if (!revoked) throw new Error("Missing Until revoked chip");
  await click(revoked);
  const save = [...dialog.querySelectorAll("button")].find((b) => b.textContent === "Save");
  if (!save) throw new Error("Missing Save");
  await click(save);
  expect(changeDuration).toHaveBeenCalledWith(dated.lines[0], undefined);
  expect(document.querySelector('[role="dialog"]')).toBeNull();
});

it("disables Change duration with a reason when no writer exists for a supported storage", async () => {
  const view = await mount(
    h(PermissionAccessRow, {
      row: dated,
      binding: { ...binding(), caps: { grantExpiry: true } },
      storage: "https://pod.test/",
      view: "overview",
      technical: false,
      alwaysExpanded: true,
    }),
  );
  expect(
    view.host.querySelector<HTMLButtonElement>('[aria-label="Change duration of Files for Bob"]')
      ?.disabled,
  ).toBe(true);
  expect(
    view.host.querySelector(
      '[aria-label="Changing how long access lasts isn\'t available here yet"]',
    ),
  ).not.toBeNull();
});

const lwsRow: AgentRow = {
  ...dated,
  lines: dated.lines.map((line) => ({
    ...line,
    resources: line.resources.map((resource) => ({
      ...resource,
      isContainer: false,
      url: "https://pod.test/drive/Work/a.txt",
      source: "https://pod.test/grants/1",
      node: "https://pod.test/grants/1",
      system: "lws" as const,
    })),
  })),
};

it("explains that LWS access can't be removed here while its end date can still change", async () => {
  const state = binding();
  const changeDuration = vi.fn(async () => {});
  const view = await mount(
    h(PermissionAccessRow, {
      row: lwsRow,
      binding: { ...state, caps: { grantExpiry: true }, changeDuration },
      storage: "https://pod.test/",
      view: "overview",
      technical: false,
      alwaysExpanded: true,
    }),
  );
  const copy =
    "Removing access granted on this storage isn't available here yet; you can change when it ends";
  const toggle = view.host.querySelector<HTMLButtonElement>(".hm-permission-line [role=switch]");
  expect(toggle?.disabled).toBe(true);
  expect(view.host.querySelectorAll(`[aria-label="${copy}"]`).length).toBeGreaterThanOrEqual(2);
  const all = [...view.host.querySelectorAll<HTMLButtonElement>("button")].find(
    (button) => button.textContent === "Revoke all",
  );
  expect(all?.disabled).toBe(true);
  if (toggle) await click(toggle);
  expect(state.revoke).not.toHaveBeenCalled();
  const change = view.host.querySelector<HTMLButtonElement>(
    '[aria-label="Change duration of Files for Bob"]',
  );
  expect(change?.disabled).toBe(false);
});

it("says what holds when an LWS duration change stopped part-way", async () => {
  const { toast } = await import("@jeswr/suite-ui");
  const error = vi.spyOn(toast, "error").mockImplementation(() => "");
  const failure = new LwsExpiryChangeError(
    "https://pod.test/drive/Work/a.txt",
    "both",
    [],
    1,
    new Error("boom"),
  );
  const changeDuration = vi
    .fn<(line: unknown, expiresAt: string | undefined) => Promise<void>>()
    .mockRejectedValueOnce(failure)
    .mockRejectedValueOnce(new Error("offline"));
  const view = await mount(
    h(PermissionAccessRow, {
      row: lwsRow,
      binding: { ...binding(), caps: { grantExpiry: true }, changeDuration },
      storage: "https://pod.test/",
      view: "overview",
      technical: false,
      alwaysExpanded: true,
    }),
  );
  const save = async () => {
    const change = view.host.querySelector<HTMLButtonElement>(
      '[aria-label="Change duration of Files for Bob"]',
    );
    if (!change) throw new Error("Missing Change duration");
    await click(change);
    const dialog = document.querySelector('[role="dialog"]') as HTMLElement;
    const button = [...dialog.querySelectorAll("button")].find((b) => b.textContent === "Save");
    if (!button) throw new Error("Missing Save");
    await click(button);
  };
  await save();
  expect(error).toHaveBeenLastCalledWith("Couldn't change access for Bob", {
    duration: Number.POSITIVE_INFINITY,
    description: failure.message,
  });
  expect(failure.message).toContain("both the old and the new grant may now exist");
  await act(async () => key(document.activeElement as HTMLElement, "Escape"));
  await save();
  expect(error).toHaveBeenLastCalledWith("Couldn't change access for Bob", {
    duration: Number.POSITIVE_INFINITY,
  });
  error.mockRestore();
});
