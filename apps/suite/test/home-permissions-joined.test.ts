// AUTHORED-BY Claude Opus 5.6
// One share writes rules in several places. Permissions shows it as one thing with one switch, and
// the switch takes away everything the share gave.
import type { Grant } from "@jeswr/pod-access";
import { addGrant, readGrants } from "@jeswr/pod-access/roles";
import { NS } from "@jeswr/suite-vocab";
import { describe, expect, it } from "vitest";
import { classificationForType } from "../src/apps/home/lib/model/classify";
import {
  type AgentRow,
  aggregateHoldings,
  applyRevoke,
  loadPermissions,
  planRevoke,
  type WalkedAccess,
} from "../src/apps/home/lib/permissions";
import { isSetUpOnly, isSetUpPlace } from "../src/apps/home/lib/permissions/set-up";
import {
  accessLeft,
  consequenceText,
  dataTypeLabel,
  keptLines,
  leftOverLines,
  leftText,
  lineLabels,
  lineRole,
  placesText,
  setUpText,
} from "../src/apps/home/lib/permissions/view";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { buildDemoSeed, DEMO_ROOT, DEMO_WEBID } from "../src/lib/demo-pod/seed";

const ROOT = "https://pod.test/";
const OWNER = `${ROOT}profile#me`;
const BOB = "https://bob.test/profile#me";
const DOC = `${ROOT}docs/plan.ttl`;
const PARTS = `${ROOT}docs/plan/`;
const ROOM = `${ROOT}chat/rooms/team/`;
const PART_OF_ROOM = `${ROOM}members/${"a".repeat(32)}/`;
type Extra = Partial<Grant> & { rule?: string };

/** One place with a rule of its own for Bob (or for whoever `who` names). */
function place(url: string, modes: Grant["modes"] | undefined, extra: Extra = {}): WalkedAccess {
  const { rule = "bob", ...grant } = extra;
  const source = { url: `${url}.acl`, node: `${url}.acl#${rule}` };
  return {
    url,
    isContainer: url.endsWith("/"),
    system: "wac",
    inherited: false,
    policy: {
      grants: modes
        ? [
            {
              who: [[{ kind: "agent", webId: BOB }]],
              modes,
              appliesTo: "resource",
              except: [],
              source,
              ...grant,
            },
          ]
        : [],
      denials: [],
    },
  };
}
const read: Grant["modes"] = new Set(["read"]);
const write: Grant["modes"] = new Set(["read", "write"]);
function rowsOf(
  nodes: WalkedAccess[],
  type = "docs",
  records?: Parameters<typeof aggregateHoldings>[1]["records"],
  truncated = false,
) {
  return aggregateHoldings(nodes, {
    webId: OWNER,
    storage: ROOT,
    truncated,
    classify: (url) =>
      url.endsWith(".ttl") && !url.includes("/chat/") ? classificationForType(type) : undefined,
    nameOf: (url) => (url === DOC ? "Launch plan" : url === ROOM ? "Team chat" : undefined),
    ...(records ? { records } : {}),
  });
}
const bob = (nodes: WalkedAccess[], type?: string) =>
  rowsOf(nodes, type).rows.find((row) => row.id === BOB) as AgentRow;
const urls = (row: AgentRow) => row.lines.map((line) => line.resources.map((r) => r.url));

describe("a document and its folder", () => {
  it("is one line named after the document, and covers every place", () => {
    const row = bob([place(PARTS, write), place(`${PARTS}comments/`, write), place(DOC, write)]);
    expect(row.lines).toHaveLength(1);
    const [line] = row.lines;
    expect(line).toMatchObject({
      role: "editor",
      dataType: { id: "docs" },
      item: { kind: "document", url: DOC, name: "Launch plan" },
    });
    // The document first: it is what gets closed first.
    expect(line?.resources[0]?.url).toBe(DOC);
    expect(line?.resources.map((r) => r.url).sort()).toEqual(
      [PARTS, `${PARTS}comments/`, DOC].sort(),
    );
    expect(placesText(row.lines, ROOT)).toBe("Launch plan");
    // One switch: every document that gave access is changed.
    const plan = planRevoke(line as AgentRow["lines"][number], "line");
    expect(new Set(plan.changes.map((change) => change.source)).size).toBe(3);
  });

  it("says when only the edits, pictures and comments are shared", () => {
    const row = bob([place(DOC, undefined), place(PARTS, read)]);
    expect(row.lines).toHaveLength(1);
    expect(row.lines[0]?.item).toEqual({ kind: "parts", url: DOC, name: "Launch plan" });
    expect(placesText(row.lines, ROOT)).toBe("the edits, pictures and comments of Launch plan");
    // Shown with a line that does cover the document, the name alone is right.
    const whole = bob([place(DOC, read), place(PARTS, read)]).lines;
    expect(placesText([...row.lines, ...whole], ROOT)).toBe("Launch plan");
  });

  it("calls someone who may only add comments a commenter", () => {
    const row = bob([
      place(DOC, read),
      place(PARTS, read),
      place(`${PARTS}comments/`, new Set(["read", "append"])),
      place(`${PARTS}comments/one.ttl`, write),
    ]);
    expect(row.lines).toHaveLength(1);
    expect(row.lines[0]?.role).toBe("commenter");
    expect(bob([place(DOC, read), place(PARTS, read)]).lines[0]?.role).toBe("viewer");
  });

  it("also joins a note, which is a document too", () => {
    expect(bob([place(DOC, read), place(PARTS, read)], "notes").lines).toHaveLength(1);
  });

  it("leaves a document shared on its own as it was", () => {
    const row = bob([place(DOC, read), place(PARTS, undefined)]);
    expect(row.lines).toHaveLength(1);
    expect(row.lines[0]?.item).toBeUndefined();
  });

  it("never joins a folder that only has a document's name", () => {
    // It holds something Docs would not have put there.
    const other = `${PARTS}holiday.jpg`;
    const row = bob([place(DOC, read), place(PARTS, read), place(other, read)]);
    expect(row.lines.every((line) => !line.item)).toBe(true);
    // Beside something that isn't a document, it is a folder like any other.
    expect(
      bob([place(DOC, read), place(PARTS, read)], "bookmarks").lines.every((line) => !line.item),
    ).toBe(true);
  });

  it("keeps apart what ends, or is given, differently", () => {
    const at = (url: string) => `${url}.acl#bob`;
    const records = (entries: [string, object][]) =>
      new Map(entries) as unknown as Parameters<typeof rowsOf>[2];
    const nodes = [place(DOC, read), place(PARTS, read)];
    const lines = (entries: [string, object][]) =>
      rowsOf(nodes, "docs", records(entries)).rows.find((row) => row.id === BOB)?.lines ?? [];
    expect(lines([[at(PARTS), { expiresAt: "2099-01-01T00:00:00Z" }]])).toHaveLength(2);
    expect(
      lines([
        [at(DOC), { purpose: { label: "Work" } }],
        [at(PARTS), { purpose: { label: "Research" } }],
      ]),
    ).toHaveLength(2);
    // One stated purpose covers the share it was stated for.
    const joined = lines([[at(PARTS), { purpose: { label: "Work" } }]]);
    expect(joined).toHaveLength(1);
    expect(joined[0]?.purpose).toEqual({ label: "Work" });
    // Two rules on the document itself, one with a purpose, are two shares with a switch each.
    const both = rowsOf(
      [
        {
          ...place(DOC, read),
          policy: {
            grants: [
              ...place(DOC, read, { rule: "study" }).policy.grants,
              ...place(DOC, read).policy.grants,
            ],
            denials: [],
          },
        },
        place(PARTS, read),
      ],
      "docs",
      records([[`${DOC}.acl#study`, { purpose: { label: "Study" } }]]),
    ).rows.find((row) => row.id === BOB)?.lines;
    expect(both).toHaveLength(2);
    expect(both?.find((line) => line.purpose)?.resources.map((r) => r.url)).toEqual([DOC]);
    expect(both?.find((line) => !line.purpose)?.resources.map((r) => r.url)).toEqual([DOC, PARTS]);
    // Access through one app only is not access through any.
    const clause: Grant["who"] = [
      [
        { kind: "agent", webId: BOB },
        { kind: "origin", origin: "https://app.test" },
      ],
    ];
    expect(bob([place(DOC, read), place(PARTS, read, { who: clause })]).lines).toHaveLength(2);
  });

  it("says what stays when only one of an item's lines is removed", () => {
    const records = new Map([[`${PARTS}.acl#bob`, { expiresAt: "2099-01-01T00:00:00Z" }]]);
    const row = rowsOf([place(DOC, read), place(PARTS, read)], "docs", records as never).rows.find(
      (row) => row.id === BOB,
    ) as AgentRow;
    const [doc, parts] = ["document", "parts"].map((kind) =>
      row.lines.find((line) => (line.item?.kind ?? "document") === kind),
    ) as [AgentRow["lines"][number], AgentRow["lines"][number]];
    expect(keptLines(row, doc, {})).toEqual([parts]);
    expect(consequenceText(doc, "Bob", ROOT, undefined, keptLines(row, doc, {}))).toBe(
      "This ends one way Bob can open your Documents (Launch plan). Bob still has access to your Documents (the edits, pictures and comments of Launch plan)",
    );
    // The folder's line names the document it belongs to, and what stays.
    expect(consequenceText(parts, "Bob", ROOT, undefined, keptLines(row, parts, {}))).toBe(
      "This ends one way Bob can open your Documents (the edits, pictures and comments of Launch plan). Bob still has access to your Documents (Launch plan)",
    );
    const study = { ...doc, purpose: { label: "Study" } };
    expect(consequenceText(study, "Bob", ROOT, undefined, [parts])).toContain(
      "Study will stop working in Bob. Bob still has access to",
    );
    // Once the other is removed too, nothing is left.
    expect(keptLines(row, doc, { [parts.key]: {} })).toEqual([]);
  });

  it("never says someone keeps what the same click takes away", () => {
    const folder = `${ROOT}drive/Work/`;
    const plan = `${folder}plan.ttl`;
    const scan = `${folder}scan.pdf`;
    const rule = { url: `${folder}.acl`, node: `${folder}.acl#bob` };
    const inside = (url: string): WalkedAccess => ({
      ...place(url, read, { appliesTo: "members", source: rule }),
      inherited: true,
      inheritedFrom: folder,
    });
    const names: Record<string, string> = { [plan]: "Quarter plan", [scan]: "scan.pdf" };
    const held = (extra: WalkedAccess[] = []) =>
      aggregateHoldings(
        [place(folder, read, { appliesTo: "both" }), inside(plan), inside(scan), ...extra],
        {
          webId: OWNER,
          storage: ROOT,
          classify: (url) =>
            url === folder
              ? classificationForType("files")
              : classificationForType(url === scan ? "photos" : "docs"),
          nameOf: (url) => names[url],
        },
      ).rows.find((row) => row.id === BOB) as AgentRow;
    const row = held();
    // One rule, shown once for each kind of data in the folder.
    expect(row.lines).toHaveLength(3);
    for (const line of row.lines) {
      expect(keptLines(row, line, {}), line.dataType?.label).toEqual([]);
      const text = consequenceText(line, "Bob", ROOT, undefined, keptLines(row, line, {}));
      expect(text).toMatch(/^Bob will lose access to your /);
      expect(text).not.toContain("still has access");
    }
    // A rule on the document itself is another matter: it stays when the folder's goes.
    const both = held([place(plan, read, { rule: "own" })]);
    const files = both.lines.find((line) => line.dataType?.id === "files");
    const kept = keptLines(both, files as AgentRow["lines"][number], {});
    expect(kept.map((line) => line.resources.map((r) => r.source))).toEqual([[`${plan}.acl`]]);
    // Of a line that is only partly taken away, the rest is named.
    const [first, second] = both.lines as [AgentRow["lines"][number], AgentRow["lines"][number]];
    const mixed = {
      ...first,
      key: "mixed",
      resources: [...first.resources, ...kept.flatMap((l) => l.resources)],
    };
    const partly = keptLines({ ...both, lines: [mixed, second] }, first, {});
    expect(partly.flatMap((line) => line.resources.map((r) => r.source))).toContain(`${plan}.acl`);
    expect(partly.flatMap((line) => line.resources.map((r) => r.source))).not.toContain(rule.url);
  });

  it("leaves a folder further up, which covers more, on a line of its own", () => {
    const docs = `${ROOT}docs/`;
    const inherited = (url: string): WalkedAccess => ({
      ...place(url, read, {
        appliesTo: "members",
        source: { url: `${docs}.acl`, node: `${docs}.acl#bob` },
      }),
      inherited: true,
      inheritedFrom: docs,
    });
    const row = bob([place(docs, read, { appliesTo: "both" }), inherited(DOC), inherited(PARTS)]);
    expect(row.lines.every((line) => !line.item)).toBe(true);
  });

  it("counts a public document once, with its folder", () => {
    const who: Grant["who"] = [[{ kind: "public" }]];
    const { summary } = rowsOf([place(DOC, read, { who }), place(PARTS, read, { who })]);
    expect(summary.publicItems).toBe(1);
  });

  it("names a left-over part by itself", () => {
    const row = bob([place(DOC, read), place(PARTS, read)]);
    const [line] = row.lines as [AgentRow["lines"][number]];
    const left = (wanted: (url: string) => boolean) =>
      leftOverLines([
        {
          ...line,
          resources: line.resources.map((r) =>
            wanted(r.url) ? { ...r, leftOver: `${ROOT}docs/` } : r,
          ),
        },
      ]);
    expect(left(() => true)[0]?.item).toEqual(line.item);
    expect(left((url) => url === PARTS)[0]?.item).toBeUndefined();
    expect(urls({ ...row, lines: left((url) => url === PARTS) })).toEqual([[PARTS]]);
  });
});

describe("a chat room", () => {
  const room = (folder: string, rule: string) => [
    place(folder, read, { rule }),
    place(`${folder}index.ttl`, read, { rule }),
    place(`${folder}members/${"a".repeat(32)}/`, write, { rule: "writer" }),
  ];

  it("is one line, and is left in Chat, which would give the access back", () => {
    const row = bob(room(ROOM, "members"));
    expect(row.lines).toHaveLength(1);
    expect(row.lines[0]).toMatchObject({
      dataType: { label: "Chat" },
      item: { kind: "room", url: ROOM, name: "Team chat", inChat: true },
    });
    expect(lineRole(row.lines[0] as AgentRow["lines"][number])).toBe("Can read and send messages");
    expect(placesText(row.lines, ROOT)).toBe("Team chat");
    const reader = bob([place(ROOM, read, { rule: "members" }), place(PART_OF_ROOM, undefined)]);
    expect(lineRole(reader.lines[0] as AgentRow["lines"][number])).toBe("Can see");
  });

  it("keeps a working switch where Chat has no Remove", () => {
    // A direct message has two people and no member management.
    const direct = bob(room(`${ROOT}chat/rooms/dm-0123456789abcdef/`, "members"));
    expect(direct.lines).toHaveLength(1);
    expect(direct.lines[0]?.item?.inChat).toBeUndefined();
    expect(placesText(direct.lines, ROOT)).toBe("Direct messages");
    // A room from before member folders.
    const old = bob([place(ROOM, write, { rule: "members" })]);
    expect(old.lines[0]?.item).toMatchObject({ kind: "room" });
    expect(old.lines[0]?.item?.inChat).toBeUndefined();
    // Access somebody gave in Permissions or Drive isn't on Chat's list.
    const given = bob([
      place(`${ROOM}index.ttl`, read, { rule: "extra" }),
      place(PART_OF_ROOM, undefined),
    ]);
    expect(given.lines[0]?.item?.inChat).toBeUndefined();
  });

  it("knows a room Chat manages, and claims no less than it may give, when the check stopped early", () => {
    const row = rowsOf([place(ROOM, read, { rule: "members" })], "docs", undefined, true).rows.find(
      (row) => row.id === BOB,
    ) as AgentRow;
    const [line] = row.lines as [AgentRow["lines"][number]];
    expect(line.item?.inChat).toBe(true);
    expect(lineRole(line)).toBe("Can read, and may be able to send messages");
    const state = { rows: [row], removed: {}, failures: [], truncated: true };
    expect(leftText("Bob", accessLeft(row, state))).toContain("stays on the member list of");
    // A member's folder that couldn't be read leaves the same doubt; one elsewhere leaves none.
    const unread = (url: string) =>
      lineRole(
        aggregateHoldings([place(ROOM, read, { rule: "members" })], {
          webId: OWNER,
          classify: () => undefined,
          unread: new Set([url]),
        }).rows[0]?.lines[0] as AgentRow["lines"][number],
      );
    expect(unread(PART_OF_ROOM)).toBe("Can read, and may be able to send messages");
    expect(unread(ROOM)).toBe("Can read, and may be able to send messages");
    expect(unread(DOC)).toBe("Can see");
    // Found in the member's own folder, it is no guess.
    const found = rowsOf(room(ROOM, "members"), "docs", undefined, true).rows[0] as AgentRow;
    expect(lineRole(found.lines[0] as AgentRow["lines"][number])).toBe(
      "Can read and send messages",
    );
  });

  it("says after Revoke all that the person is still on the member list", () => {
    const row = { ...bob(room(ROOM, "members")), name: "Bob" };
    const state = { rows: [row], removed: {}, failures: [], truncated: false };
    expect(leftText("Bob", accessLeft(row, state))).toContain(
      "Bob stays on the member list of Team chat",
    );
    const [line] = row.lines as [AgentRow["lines"][number]];
    expect(accessLeft(row, { ...state, removed: { [line.key]: {} } }).rooms).toBeUndefined();
    // Without a name of its own, the room's folder names it.
    const { name: _, ...item } = line.item as NonNullable<typeof line.item>;
    const unnamed = { ...row, lines: [{ ...line, item }] };
    expect(accessLeft(unnamed, { ...state, rows: [unnamed] }).rooms).toEqual(["team"]);
  });
});

describe("an account nobody has used yet", () => {
  const who: Grant["who"] = [[{ kind: "public" }]];
  const open = (url: string, extra: Extra = {}) => place(url, read, { who, ...extra });
  const untouched = () => [
    open(ROOT),
    open(`${ROOT}README`),
    open(`${ROOT}profile`),
    place(`${ROOT}inbox/`, new Set(["append"]), { who }),
  ];
  const publicRow = (nodes: WalkedAccess[]) => rowsOf(nodes).rows[0] as AgentRow;

  it("has a public profile and top folder, which is no warning", () => {
    expect(isSetUpOnly(publicRow(untouched()), ROOT, OWNER)).toBe(true);
    expect(rowsOf(untouched()).summary).toEqual({
      apps: 0,
      people: 0,
      publicItems: 3,
      publicSetUp: 3,
      publicProfile: true,
    });
  });

  it("isn't calm about a profile anyone can change", () => {
    const profile = `${ROOT}profile`;
    const summary = (...nodes: WalkedAccess[]) => rowsOf(nodes).summary;
    expect(summary(open(profile)).publicSetUp).toBe(1);
    expect(summary(place(profile, write, { who })).publicSetUp).toBeUndefined();
    // Two rules that together give it, one of them without Read.
    const two = {
      ...open(profile),
      policy: {
        grants: [
          ...open(profile).policy.grants,
          ...place(profile, new Set(["append"]), { who, rule: "add" }).policy.grants,
        ],
        denials: [],
      },
    };
    expect(summary(two).publicSetUp).toBeUndefined();
    // The profile's folder is counted for all that is in it.
    const inFolder = (card: WalkedAccess) =>
      aggregateHoldings([open(`${ROOT}profile/`, { appliesTo: "both" }), card], {
        webId: `${ROOT}profile/card#me`,
        storage: ROOT,
        classify: () => undefined,
      }).summary;
    expect(inFolder(open(`${ROOT}profile/card`))).toMatchObject({
      publicItems: 1,
      publicSetUp: 1,
      publicProfile: true,
    });
    const writable = inFolder(place(`${ROOT}profile/card`, write, { who }));
    expect(writable.publicItems).toBe(1);
    expect(writable.publicSetUp).toBeUndefined();
  });

  it("says the profile is public only when it is", () => {
    const calm = "This is how your account was set up.";
    const said = `${calm} Your profile is public so people can find you.`;
    expect(setUpText(publicRow(untouched()), OWNER)).toBe(said);
    const others = untouched().filter(({ url }) => url !== `${ROOT}profile`);
    expect(setUpText(publicRow(others), OWNER)).toBe(calm);
    expect(rowsOf(others).summary.publicProfile).toBeUndefined();
    const folder = publicRow([open(`${ROOT}profile/`, { appliesTo: "members" })]);
    expect(setUpText(folder, `${ROOT}profile/card#me`)).toBe(said);
    expect(setUpText(folder, `${ROOT}me#me`)).toBe(calm);
  });

  it("still warns about anything more", () => {
    for (const more of [
      open(DOC),
      open(ROOT, { appliesTo: "members" }),
      place(`${ROOT}profile`, write, { who }),
      open("https://elsewhere.test/card"),
    ]) {
      const nodes = [...untouched().filter(({ url }) => url !== more.url), more];
      expect(isSetUpOnly(publicRow(nodes), ROOT, OWNER), more.url).toBe(false);
    }
    // A folder that can only be listed hides nothing public inside it.
    expect(rowsOf([open(ROOT), open(DOC)]).summary).toMatchObject({
      publicItems: 2,
      publicSetUp: 1,
    });
    expect(rowsOf([open(ROOT, { appliesTo: "both" }), open(DOC)]).summary.publicItems).toBe(1);
    const person = bob([place(DOC, read)]);
    expect(isSetUpOnly(person, ROOT, OWNER)).toBe(false);
    const elsewhere = { url: "https://other.example/", modes: ["read" as const] };
    expect(isSetUpPlace(elsewhere, ROOT, OWNER)).toBe(false);
    const folder = { url: `${ROOT}profile/`, modes: ["read" as const] };
    expect(isSetUpPlace(folder, ROOT, `${ROOT}profile/card#me`)).toBe(true);
    expect(isSetUpPlace(folder, ROOT, `${ROOT}me#me`)).toBe(false);
  });

  it("calls the top folder that, whatever is in it", () => {
    const presentations = classificationForType("presentations");
    const label = (appliesTo: Grant["appliesTo"]) => {
      const { rows } = aggregateHoldings([open(ROOT, { appliesTo })], {
        webId: OWNER,
        classify: () => presentations,
      });
      const lines = (rows[0] as AgentRow).lines;
      return [
        ...lines.map((line) => dataTypeLabel(line, ROOT)),
        ...lineLabels(lines, ROOT),
        placesText(lines, ROOT),
        consequenceText(lines[0] as AgentRow["lines"][number], "Bob", ROOT),
      ];
    };
    expect(label("resource")).toEqual([
      "Top folder",
      "Top folder · Your pod's top folder itself",
      "your top folder",
      "Bob will lose access to your top folder",
    ]);
    expect(label("both")).toEqual([
      "Whole pod",
      "Whole pod",
      "your whole pod",
      "Bob will lose access to your whole pod",
    ]);
  });
});

describe("an album and its photos", () => {
  const Album = `${ROOT}photos/albums/trip.ttl`;
  const Photo = `${ROOT}photos/items/a.ttl`;
  const kept = (nodes: WalkedAccess[], photosOf?: () => string[]) =>
    aggregateHoldings(nodes, {
      webId: OWNER,
      storage: ROOT,
      classify: () => undefined,
      ...(photosOf ? { photosOf } : {}),
    }).rows.find((row) => row.id === BOB) as AgentRow;

  it("stay apart when the album couldn't be read, or gives access in another way", () => {
    const app = [
      [
        { kind: "agent" as const, webId: BOB },
        { kind: "origin" as const, origin: "https://app.test" },
      ],
    ];
    const both = [place(Album, read), place(Photo, read)];
    expect(urls(kept(both, () => [Photo]))).toEqual([[Album, Photo]]);
    expect(kept(both).lines.map(({ item }) => item?.kind)).toEqual(["album", "photo"]);
    const other = kept([place(Album, read), place(Photo, read, { who: app })], () => [Photo]);
    expect(urls(other)).toEqual([[Album], [Photo]]);
    expect(other.lines[1]?.item).toBeUndefined();
  });
});

it("takes a shared document away whole, comments included, and Undo gives it back", async () => {
  const pod = createDemoPod({
    root: DEMO_ROOT,
    seed: await buildDemoSeed(Date.now(), { calendar: false }),
  });
  const options = { fetch: pod.fetch, storage: DEMO_ROOT, webId: DEMO_WEBID, maxDepth: 8 };
  const doc = `${DEMO_ROOT}docs/shared-whole.ttl`;
  await pod.fetch(doc, {
    method: "PUT",
    headers: { "content-type": "text/turtle" },
    body: `<#it> a <${NS.POD_DOCS}Document>; <https://schema.org/name> "Shared whole".`,
  });
  const parts = `${doc.slice(0, -4)}/`;
  const places = [doc, parts, `${parts}comments/`];
  await pod.fetch(`${parts}comments/one.ttl`, {
    method: "PUT",
    headers: { "content-type": "text/turtle" },
    body: '<#it> <https://schema.org/text> "Hi".',
  });
  for (const url of places) {
    const done = await addGrant(
      [url],
      { agent: { type: "webid", id: BOB }, role: "viewer", inherited: false, source: "" },
      {
        fetch: pod.fetch,
        webId: DEMO_WEBID,
        root: DEMO_ROOT,
        kind: url.endsWith("/") ? "folder" : "resource",
      },
    );
    expect(done.failed).toEqual([]);
  }
  const holds = async () =>
    (
      await Promise.all(
        places.map(async (url) =>
          (
            await readGrants(url, {
              fetch: pod.fetch,
              root: DEMO_ROOT,
              kind: url.endsWith("/") ? "folder" : "resource",
            })
          ).grants.some(({ agent }) => "id" in agent && agent.id === BOB),
        ),
      )
    ).filter(Boolean).length;
  const row = async () => (await loadPermissions(options)).rows.find((r) => r.id === BOB);
  const shared = await row();
  expect(shared?.lines).toHaveLength(1);
  expect(shared?.lines[0]?.item).toMatchObject({ kind: "document", url: doc });
  expect(await holds()).toBe(3);
  const result = await applyRevoke(
    planRevoke(shared?.lines[0] as AgentRow["lines"][number], "line"),
    options,
  );
  expect(await holds()).toBe(0);
  expect(await row()).toBeUndefined();
  await applyRevoke(result.undo, options);
  expect(await holds()).toBe(3);
  expect((await row())?.lines).toHaveLength(1);
});
