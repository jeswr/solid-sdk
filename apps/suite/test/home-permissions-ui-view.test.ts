// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Codex GPT-6
import { describe, expect, it } from "vitest";
import type { AgentRow, PermissionLine } from "../src/apps/home/lib/permissions";
import { DEMO_APP_ROOT } from "../src/apps/home/lib/permissions/demo-app";
import {
  accessLeft,
  accountLine,
  agentHref,
  agentId,
  agentName,
  consequenceText,
  dataTypeLabel,
  dataTypeLabels,
  durationLabel,
  failureNotice,
  featureLabel,
  folderScopeLabel,
  leftText,
  lineLabels,
  parentNames,
  permissionDate,
  placesText,
  relativePath,
  resourceScopeLabel,
  revokeCopy,
  sameAgent,
  uncheckedNotice,
  visibleRows,
} from "../src/apps/home/lib/permissions/view";
import { accessRequestsEnabled } from "../src/shell/share/requests-on";

const root = "https://pod.test/";
const resource = {
  url: `${root}drive/Work/`,
  isContainer: true,
  modes: ["read"] as ["read"],
  inherited: false,
  source: `${root}drive/Work/.acl`,
  node: "urn:grant",
};
const line: PermissionLine = {
  key: "files",
  dataType: { id: "files", label: "Files" },
  domainId: "documents",
  resources: [resource],
  role: "viewer",
  modes: ["read"],
  inherited: false,
};
const bob: AgentRow = { key: "bob", kind: "person", id: "https://bob.test/card#me", lines: [line] };
const row = (overrides: Partial<AgentRow>) => ({ ...bob, ...overrides });

describe("permission copy and navigation", () => {
  it("uses names and safe fallback hosts, with plain names for pinned agents", () => {
    expect(agentName(bob)).toBe("bob.test");
    expect(agentName(row({ name: "Bob" }))).toBe("Bob");
    expect(agentName(row({ name: "  " }))).toBe("bob.test");
    expect(agentName(row({ kind: "public" }))).toBe("Anyone with the link");
    expect(agentName(row({ kind: "authenticated" }))).toBe("Anyone signed in");
    expect(agentName(row({ id: "not a URL" }))).toBe("Unknown account");
    expect(agentName(row({ id: "urn:person:bob" }))).toBe("Unknown account");
  });
  it("formats UTC dates, expiry, purposes and consequences without inventing metadata", () => {
    expect(permissionDate("2026-11-01")).toBe("Nov 1, 2026");
    for (const value of [undefined, "", "invalid"])
      expect(permissionDate(value)).toBe("Date unknown");
    expect(durationLabel(line)).toBe("Until revoked");
    expect(durationLabel({ ...line, expiresAt: "2026-12-01" })).toBe("Until Dec 1, 2026");
    expect(featureLabel(line, "Bob")).toBe("Used by Bob");
    expect(consequenceText(line, "Bob", root)).toBe("Bob will lose access to your Files (Work)");
    const purpose = { ...line, purpose: { label: "Build your training plan" } };
    expect(featureLabel(purpose, "Coach")).toBe("Build your training plan");
    expect(consequenceText(purpose, "Coach", root)).toBe(
      "Build your training plan will stop working in Coach",
    );
    expect(featureLabel({ ...line, purpose: { label: "" } }, "Bob")).toBe("Used by Bob");
  });
  it("labels binary Drive holdings, unknown data and distinct confirmation data types", () => {
    expect(dataTypeLabel(line, root)).toBe("Files");
    expect(dataTypeLabel({ ...line, dataType: undefined }, root)).toBe("Files");
    expect(dataTypeLabel({ ...line, dataType: undefined, resources: [] }, root)).toBe("Other data");
    expect(
      dataTypeLabel(
        {
          ...line,
          dataType: undefined,
          resources: [{ ...resource, url: `${root}other` }],
        },
        root,
      ),
    ).toBe("Other data");
    // Files is relative to the pod root, not the origin root.
    const nested = `${root}alice/`;
    const podFiles = { ...resource, url: `${nested}drive/Work/` };
    expect(dataTypeLabel({ ...line, dataType: undefined, resources: [podFiles] }, nested)).toBe(
      "Files",
    );
    expect(dataTypeLabel({ ...line, dataType: undefined, resources: [podFiles] }, root)).toBe(
      "Other data",
    );
    expect(dataTypeLabel({ ...line, dataType: undefined, resources: [resource] }, nested)).toBe(
      "Other data",
    );
    const contacts = { ...line, key: "contacts", dataType: { id: "contacts", label: "Contacts" } };
    const person = row({ name: "Bob", lines: [line, line, contacts] });
    expect(dataTypeLabels(person, root)).toEqual(["Files", "Contacts"]);
    expect(revokeCopy(person, root)).toEqual({
      title: "Remove all access for Bob?",
      description: `Bob will no longer be able to see or change Files (Work), Contacts (Work). You can share again later. Account ID: ${person.id}`,
    });
    expect(revokeCopy(row({ lines: [] }), root).description).toContain("your data");
    for (const kind of ["public", "authenticated"] as const) {
      expect(revokeCopy(row({ kind }), root).title).toBe("Make private?");
      expect(revokeCopy(row({ kind }), root).description).toContain(
        "Remove all public and signed-in access",
      );
    }
  });
  it("names the demo app and Wallet, without relabelling a folder in a different account", () => {
    const demo = {
      ...line,
      resources: [{ ...resource, url: DEMO_APP_ROOT }],
      folderScope: "members" as const,
    };
    expect(folderScopeLabel(demo, "https://alice.demo.pod/")).toBe("Everything in NoteNest");
    const other = { ...demo, resources: [{ ...resource, url: `${root}apps/notenest/` }] };
    expect(folderScopeLabel(other, root)).toBe("Everything in notenest");
    expect(
      dataTypeLabel(
        {
          ...line,
          dataType: undefined,
          resources: [{ ...resource, url: `${root}wallet/credentials/test.json` }],
        },
        root,
      ),
    ).toBe("Wallet");
  });
  // An expanded person used to say only "Other data", so nobody could judge "Revoke all".
  it("names the app and the items a line covers, and counts what has no readable name", () => {
    const at = (...paths: string[]): PermissionLine => ({
      ...line,
      key: paths.join(),
      dataType: undefined,
      resources: paths.map((path) => ({ ...resource, url: root + path })),
    });
    const room = at("chat/rooms/lisbon-weekend/");
    expect(dataTypeLabel(room, root)).toBe("Chat");
    expect(dataTypeLabel(at("chat/rooms/a/", "notes/b.ttl"), root)).toBe("Other data");
    expect(dataTypeLabel(at("chat"), root)).toBe("Other data");
    expect(dataTypeLabel(at("constructor/x"), root)).toBe("Other data");
    expect(placesText([room], root)).toBe("lisbon-weekend");
    expect(placesText([room, room, at("notes/Trip%20plan.ttl")], root)).toBe(
      "lisbon-weekend and Trip plan",
    );
    expect(placesText([at("a", "b", "c", "d", "e")], root)).toBe("a, b, c, and 2 more");
    const id = "notes/3f2b8c1e-7a55-4c0d-9a61-0b1c2d3e4f50.ttl";
    expect(placesText([at(id)], root)).toBe("1 item");
    expect(placesText([at(id, "notes/index.ttl")], root)).toBe("2 items");
    expect(placesText([at(id, "drive/Work/")], root)).toBe("Work and 1 more");
    expect(placesText([at("drive/%E2%80%AEtxt.exe")], root)).toBe("txt.exe");
    expect(placesText([], root)).toBe("");
    expect(revokeCopy(row({ name: "Bob", lines: [room, line] }), root).description).toContain(
      "see or change Chat (lisbon-weekend), Files (Work).",
    );
    expect(consequenceText(at("contacts/"), "Bob", root)).toBe(
      "Bob will lose access to your Contacts",
    );
  });
  it("shows readable names, not IDs, and says when the whole pod is shared", () => {
    const at = (...urls: string[]): PermissionLine => ({
      ...line,
      resources: urls.map((url) => ({ ...resource, url: root + url })),
    });
    const text = (...urls: string[]) => placesText([at(...urls)], root);
    expect(text("drive/Lisbon-weekend-2026-photos/")).toBe("Lisbon-weekend-2026-photos");
    expect(text("notes/shopping-list-0a1b2c3d4e5f.ttl")).toBe("shopping-list");
    expect(text("photos/3f2b8c1e-7a55-4c0d-9a61-0b1c2d3e4f50.jpg")).toBe("1 item");
    expect(text("notes/V1StGXR8Z5jdHi6BmyT4x.ttl")).toBe("1 item");
    expect(text("drive/A/Work/", "drive/B/Work/")).toBe("Work in A and Work in B");
    expect(text("drive/A/notes.txt", "drive/B/notes.txt")).toBe(
      "notes.txt in A and notes.txt in B",
    );
    const alice = `${root}alice/`;
    expect(placesText([at("alice/")], alice)).toBe("your whole pod");
    const whole = { ...at("alice/"), dataType: undefined, folderScope: "members" as const };
    expect(folderScopeLabel(whole, alice)).toBe("Everything in your pod");
    expect(consequenceText(whole, "Bob", alice)).toBe("Bob will lose access to your whole pod");
  });
  // Two folders with one name used to give two identical switches.
  it("gives every line's controls a different name", () => {
    const at = (key: string, path: string, folderScope?: "resource" | "members") => ({
      ...line,
      key,
      resources: [{ ...resource, url: root + path }],
      ...(folderScope ? { folderScope } : {}),
    });
    expect(lineLabels([at("a", "drive/Work/")], root)).toEqual(["Files"]);
    expect(lineLabels([at("a", "drive/Work/"), at("b", "drive/Lisbon/")], root)).toEqual([
      "Files · Work",
      "Files · Lisbon",
    ]);
    expect(lineLabels([at("a", "drive/A/Work/"), at("b", "drive/B/Work/")], root)).toEqual([
      "Files · Work · drive/A/Work/",
      "Files · Work · drive/B/Work/",
    ]);
    const halves = [at("a", "drive/Work/", "resource"), at("b", "drive/Work/", "members")];
    expect(lineLabels(halves, root)).toEqual([
      "Files · The Work folder itself",
      "Files · Everything in Work",
    ]);
    expect(consequenceText(halves[0] as PermissionLine, "Bob", root)).toBe(
      "Bob will lose access to your Files (the Work folder itself)",
    );
    const same = [at("a", "drive/A/Work/", "members"), at("b", "drive/B/Work/", "members")];
    expect(new Set(lineLabels(same, root)).size).toBe(2);
  });
  it("tells two people on one host apart, whatever they call themselves", () => {
    const [bo, carol] = ["bo", "carol"].map((id) =>
      row({ id: `https://pod.example/${id}/card#me` }),
    ) as [AgentRow, AgentRow];
    expect(agentName(bo)).toBe(agentName(carol));
    expect(accountLine(bo)).toBe("Account ID: https://pod.example/bo/card#me");
    expect(revokeCopy(bo, root).description).not.toBe(revokeCopy(carol, root).description);
    expect(agentName(row({ name: "\u202eecilA\u2066 \u00ad\u{e0041}Smith" }))).toBe("ecilA Smith");
    expect(agentName(row({ name: "\u200b" }))).toBe(new URL(row({}).id).host);
    expect(accountLine(row({ id: "https://pod.example/\u202ebo#me" }))).toBe(
      "Account ID: https://pod.example/%E2%80%AEbo#me",
    );
    expect(accountLine(row({ kind: "app", id: "native-app" }))).toBe("Client ID: native-app");
    expect(accountLine(row({ kind: "public" }))).toBeUndefined();
  });
  it("says what removing someone's access leaves in place", () => {
    const person = row({ name: "Bob", lines: [line] });
    const group = (name: string, members: string[] | undefined, url = resource.url) =>
      row({
        kind: "group",
        key: name,
        id: `${root}groups/${name}.ttl#this`,
        name,
        ...(members ? { members } : {}),
        lines: [{ ...line, key: name, resources: [{ ...resource, url }] }],
      });
    const rows = [
      person,
      group("Family", [person.id]),
      group("Team", undefined, `${root}photos/`),
      group("Others", ["https://carol.example/#me"]),
    ];
    const state = { rows, removed: {}, failures: [], truncated: false };
    const left = accessLeft(person, state);
    expect(left).toEqual({ groups: ["Family"], unread: ["Team"], everyone: [], incomplete: false });
    const copy = revokeCopy(person, root, left).description;
    expect(copy).toContain("This removes the access to Files (Work) that was given to Bob.");
    expect(copy).toContain("Bob still has access through Family.");
    expect(copy).toContain("Bob may also be in Team");
    // One line: only groups with access to the same places.
    expect(accessLeft(person, state, line)).toMatchObject({ groups: ["Family"], unread: [] });
    // A group already taken off no longer counts.
    expect(accessLeft(person, { ...state, removed: { Family: {} } }).groups).toEqual([]);
    for (const gaps of [{ truncated: true }, { failures: [{}] }]) {
      const some = accessLeft(person, { ...state, rows: [person], ...gaps });
      expect(leftText("Bob", some)).toBe(
        "Some of your pod couldn't be checked, so there may be access this doesn't remove.",
      );
      expect(revokeCopy(row({ kind: "public" }), root, some).description).toContain(
        "access found so far",
      );
    }
    expect(leftText("Bob", accessLeft(person, { ...state, rows: [person] }))).toBe("");
  });
  it("counts public and signed-in access to the same places as access left", () => {
    const person = row({ name: "Bob" });
    const all = (kind: "public" | "authenticated", url: string) =>
      row({
        kind,
        key: kind,
        id: kind,
        lines: [{ ...line, key: kind, resources: [{ ...resource, url }] }],
      });
    const state = { removed: {}, failures: [], truncated: false };
    const same = { ...state, rows: [person, all("public", resource.url)] };
    expect(accessLeft(person, same).everyone).toEqual(["Anyone with the link"]);
    expect(accessLeft(person, same, line).everyone).toEqual(["Anyone with the link"]);
    const copy = revokeCopy(person, root, accessLeft(person, same)).description;
    expect(copy).not.toContain("no longer");
    expect(copy).toContain(
      "Some of this is also shared with anyone with the link, so Bob still has access to it.",
    );
    const inside = { ...state, rows: [person, all("authenticated", `${resource.url}plan.txt`)] };
    expect(accessLeft(person, inside).everyone).toEqual(["Anyone signed in"]);
    // Elsewhere, already taken off, or the row being removed itself: nothing is left.
    const elsewhere = { ...state, rows: [person, all("public", `${root}photos/`)] };
    expect(leftText("Bob", accessLeft(person, elsewhere))).toBe("");
    expect(accessLeft(person, { ...same, removed: { public: {} } }).everyone).toEqual([]);
    expect(accessLeft(all("public", resource.url), same).everyone).toEqual([]);
  });
  it("reads access to a folder's own listing as access to the listing only", () => {
    const at = (kind: "person" | "public", url: string, scope?: "resource" | "members") =>
      row({
        kind,
        key: kind,
        name: "Bob",
        lines: [{ ...line, key: kind, resources: [{ ...resource, url, ...(scope && { scope }) }] }],
      });
    const left = (person: AgentRow, everyone: AgentRow) =>
      accessLeft(person, {
        rows: [person, everyone],
        removed: {},
        failures: [],
        truncated: false,
      }).everyone.length;
    // A server's default root: anyone can open the root's listing, and nothing in it.
    expect(left(at("person", `${root}notes/plan.ttl`), at("public", root, "resource"))).toBe(0);
    expect(left(at("person", `${root}notes/plan.ttl`), at("public", root, "members"))).toBe(1);
    expect(left(at("person", root, "members"), at("public", root, "resource"))).toBe(0);
    expect(left(at("person", root, "resource"), at("public", root))).toBe(1);
    // Taking a person off a folder leaves what is public inside it.
    expect(left(at("person", root, "members"), at("public", `${root}a.txt`))).toBe(1);
    expect(left(at("person", root, "resource"), at("public", `${root}a.txt`))).toBe(0);
  });
  it("builds reversible detail references, including both pseudo agents and bad refs", () => {
    expect(agentId(agentHref(bob).split("/").at(-1) as string)).toBe(bob.id);
    for (const kind of ["public", "authenticated"] as const) {
      expect(agentHref(row({ kind }))).toBe(`/permissions/a/${kind}`);
      expect(agentId(kind)).toBe(kind);
    }
    expect(agentId("!broken!")).toBeUndefined();
    expect(agentHref(row({ id: "urn:unsupported" }))).toBe("/permissions/a/unknown");
  });
  it("matches an origin-only app id against its round-tripped detail reference", () => {
    const app = row({ kind: "app", id: "https://app.example" });
    const id = agentId(agentHref(app).split("/").at(-1) as string);
    expect(id).toBe("https://app.example/");
    expect(sameAgent(app.id, id)).toBe(true);
    expect(sameAgent(bob.id, bob.id)).toBe(true);
    expect(sameAgent(bob.id, undefined)).toBe(false);
    expect(sameAgent("public", "https://app.example/")).toBe(false);
    expect(sameAgent(app.id, "https://other.example/")).toBe(false);
  });
  it("displays paths without revealing foreign URLs and names inherited parents", () => {
    expect(relativePath(`${root}drive/Work/Budget%202026.csv`, root)).toBe(
      "drive/Work/Budget 2026.csv",
    );
    expect(relativePath(root, root)).toBe("/");
    expect(relativePath(`${root}bad%ZZ`, root)).toBe("bad%ZZ");
    expect(relativePath("https://foreign.test/private", root)).toBe("Outside your pod");
    expect(relativePath(`${root}elsewhere`, `${root}storage/`)).toBe("Outside your pod");
    expect(parentNames(line)).toEqual([]);
    const inherited = {
      ...line,
      inherited: true,
      resources: [
        { ...resource, inherited: true, inheritedFrom: `${root}drive/Work/` },
        { ...resource, inherited: true, inheritedFrom: `${root}drive/Work/` },
        { ...resource, inherited: true, inheritedFrom: root },
        { ...resource, inherited: true, url: `${root}My%20Photos/` },
        { ...resource, inherited: true, inheritedFrom: `${root}bad%ZZ/` },
        // Only an invisible character: the address says more than an empty name.
        { ...resource, inherited: true, inheritedFrom: `${root}%E2%80%8B/` },
      ],
    };
    expect(parentNames(inherited)).toEqual([
      "Work",
      "your pod",
      "My Photos",
      "bad%ZZ",
      "%E2%80%8B",
    ]);
  });
  it("names the folder a scoped line covers", () => {
    expect(folderScopeLabel(line, root)).toBeUndefined();
    expect(folderScopeLabel({ ...line, folderScope: "members" }, root)).toBe("Everything in Work");
    expect(folderScopeLabel({ ...line, folderScope: "resource" }, root)).toBe(
      "The Work folder itself",
    );
    const top = { ...line, resources: [{ ...resource, url: root }] };
    expect(folderScopeLabel({ ...top, folderScope: "members" }, root)).toBe(
      "Everything in your pod",
    );
    expect(folderScopeLabel({ ...top, folderScope: "resource" }, root)).toBe(
      "Your pod's top folder itself",
    );
    expect(
      folderScopeLabel({ ...line, folderScope: "members", resources: [] }, root),
    ).toBeUndefined();
  });
  it("says an inherited default covers a sub-folder itself as well as its contents", () => {
    const url = `${root}drive/Work/notes/`;
    expect(resourceScopeLabel({ url, scope: "resource", inherited: false })).toBe("This folder");
    expect(resourceScopeLabel({ url, scope: "members", inherited: true, inheritedFrom: url })).toBe(
      "Everything in it",
    );
    expect(resourceScopeLabel({ url, scope: "members", inherited: false })).toBe(
      "Everything in it",
    );
    expect(
      resourceScopeLabel({
        url,
        scope: "members",
        inherited: true,
        inheritedFrom: `${root}drive/Work/`,
      }),
    ).toBe("This folder and everything in it");
  });
  it("counts unchecked items once each, with singular and plural copy", () => {
    const notice = (...paths: string[]) =>
      failureNotice(
        paths.map((path) => ({ url: root + path })),
        root,
      );
    expect(notice("a")).toBe("1 item couldn't be checked: a");
    expect(notice("a", "a")).toBe("1 item couldn't be checked: a");
    expect(notice("a", "", "a")).toBe("2 items couldn't be checked: a and your whole pod");
    expect(notice("a", "b", "c", "d", "e")).toBe(
      "5 items couldn't be checked: a, b, c, and 2 more",
    );
  });
  it("names the folders a check that stopped early left out", () => {
    const more = "More people or apps may have access there.";
    expect(uncheckedNotice([`${root}docs/a/b/`, `${root}docs/c`, `${root}chat/x`], root)).toBe(
      `Not everything in docs and chat was checked. ${more}`,
    );
    expect(uncheckedNotice(undefined, root)).toBe(
      `Your pod is large, so not everything in it was checked. ${more}`,
    );
  });
  it("finds who can see an item by its title, which its address may not say", () => {
    const shared = (name?: string) =>
      row({
        lines: [
          {
            ...line,
            resources: [
              { ...resource, url: `${root}docs/4f1a2b3c4d5e/`, ...(name ? { name } : {}) },
            ],
          },
        ],
      });
    expect(visibleRows([shared("Launch plan")], "people", "launch", root)).toHaveLength(1);
    expect(visibleRows([shared()], "people", "launch", root)).toHaveLength(0);
    expect(visibleRows([bob], "people", "work", root)).toHaveLength(1);
    expect(placesText(shared("Launch plan").lines, root)).toBe("Launch plan");
  });
  it("shows the Requests tab unless the capability is switched off", () => {
    for (const json of [
      undefined,
      "",
      "bad",
      "null",
      "{}",
      '{"accessRequests":"true"}',
      '{"accessRequests":true}',
    ])
      expect(accessRequestsEnabled(json)).toBe(true);
    expect(accessRequestsEnabled('{"accessRequests":false}')).toBe(false);
  });
});

describe("permission sorting and filtering", () => {
  it("pins pseudo agents, separates apps, sorts latest first, and uses names for ties", () => {
    const people = [
      row({ key: "z", name: "Zed" }),
      row({ key: "old", since: "2020-01-01" }),
      row({ key: "app", kind: "app" }),
      row({ key: "new", lastChanged: "2026-11-01" }),
      row({ key: "auth", kind: "authenticated" }),
      row({ key: "a", name: "Ada", since: "bad" }),
      row({ key: "public", kind: "public" }),
    ];
    expect(visibleRows(people, "people", "", root).map((r) => r.key)).toEqual([
      "public",
      "auth",
      "new",
      "old",
      "a",
      "z",
    ]);
    expect(visibleRows(people, "apps", "", root).map((r) => r.key)).toEqual(["app"]);
    expect(people[0]?.key).toBe("z");
    expect(visibleRows(people, "people", " ADA ", root).map((r) => r.key)).toEqual(["a"]);
    expect(visibleRows(people, "people", "files", root)).toHaveLength(6);
    expect(visibleRows(people, "apps", "missing", root)).toEqual([]);
    expect(
      visibleRows(
        [
          row({ key: "app1", kind: "app", name: "B" }),
          row({ key: "app2", kind: "app", name: "A" }),
        ],
        "apps",
        "",
        root,
      ).map((r) => r.name),
    ).toEqual(["A", "B"]);
  });
});
