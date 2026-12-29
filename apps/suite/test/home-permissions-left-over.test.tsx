// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// @vitest-environment jsdom
// Access on an item that was copied from a shared folder, and stayed after the folder stopped
// giving it: Permissions says so, and takes it off only when asked.
import { addGrant, MATERIALIZED_FROM, readGrants, removeGrant } from "@jeswr/pod-access/roles";
import { Toaster } from "@jeswr/suite-ui";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  configure,
  fireEvent,
  render,
  screen,
  waitFor,
} from "../../../packages/suite-ui/node_modules/@testing-library/react";
import { PermissionAccessRow } from "../src/apps/home/components/permissions/permission-access";
import {
  type AgentRow,
  aggregateHoldings,
  loadPermissions,
  type WalkedAccess,
} from "../src/apps/home/lib/permissions";
import { leftOverPlaces, removeLeftOver } from "../src/apps/home/lib/permissions/left-over";
import {
  applyRevoke,
  RestoreConflictError,
  type RestoreDelta,
} from "../src/apps/home/lib/permissions/revoke";
import { cleanUpText, leftOverLines, leftOverText } from "../src/apps/home/lib/permissions/view";
import { usePermissions } from "../src/apps/home/state/permissions";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { buildDemoSeed, DEMO_ROOT, DEMO_WEBID } from "../src/lib/demo-pod/seed";
import { BUTTON_ONLY_TOAST } from "../src/shell/undo/toasts";

const mocks = vi.hoisted(() => ({ session: undefined as unknown }));
vi.mock("../src/apps/home/components/home-app", () => ({ useHomeSession: () => mocks.session }));

const BOB = "https://bob.example/profile/card#me";
const CAROL = "https://carol.example/profile/card#me";
const TEAM = `${DEMO_ROOT}groups/left-over-team.ttl#it`;
const folder = `${DEMO_ROOT}drive/Plans/`;
const file = `${folder}budget.txt`;
const sub = `${folder}Old/`;
const nested = `${sub}notes.txt`;
const bob = { type: "webid", id: BOB } as const;
type Who = Parameters<typeof removeGrant>[1];

async function setup() {
  const pod = createDemoPod({
    root: DEMO_ROOT,
    seed: await buildDemoSeed(Date.now(), { calendar: false }),
  });
  for (const url of [file, nested])
    await pod.fetch(url, { method: "PUT", headers: { "content-type": "text/plain" }, body: "x" });
  /** Answers instead of the pod: a status by URL, or by method and URL. */
  const answers = new Map<string, number>();
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const status =
      answers.get(String(input)) ?? answers.get(`${init?.method ?? "GET"} ${String(input)}`);
    return status ? new Response(null, { status }) : pod.fetch(input, init);
  };
  const session = { mode: "demo" as const, storageUrl: DEMO_ROOT, fetch, webId: DEMO_WEBID };
  const options = (url: string) => ({
    fetch,
    webId: DEMO_WEBID,
    root: DEMO_ROOT,
    kind: url.endsWith("/") ? ("folder" as const) : ("resource" as const),
  });
  const share = async (url: string, agent: Who, role: "viewer" | "editor" = "viewer") => {
    const grant = { agent, role, inherited: false, source: "" };
    expect((await addGrant([url], grant, { ...options(url), ownRule: true })).failed).toEqual([]);
  };
  // As before copies were cleaned up: only the folder's own rule goes.
  const unshare = async (url: string, agent: Who) =>
    expect((await removeGrant([url], agent, options(url))).failed).toEqual([]);
  const load = () => loadPermissions({ fetch, storage: DEMO_ROOT, webId: DEMO_WEBID, maxDepth: 8 });
  const row = async (id = BOB) => (await load()).rows.find((r) => r.id === id) as AgentRow;
  const holders = async (url: string) =>
    (await readGrants(url, options(url))).grants
      .map(({ agent, role }) => `${"id" in agent ? agent.id : agent.type} ${role}`)
      .sort();
  return { pod, session, answers, share, unshare, load, row, holders };
}
const left = (row: AgentRow) => Object.fromEntries(leftOverPlaces(row.lines));

describe("undoing a clean-up", () => {
  async function stale() {
    const context = await setup();
    await context.share(folder, bob, "editor");
    for (const url of [file, nested]) await context.share(url, { type: "webid", id: CAROL });
    await context.unshare(folder, bob);
    await context.share(folder, bob);
    const found = await context.row();
    const restore: RestoreDelta[] = [];
    const clear = () =>
      removeLeftOver(found, leftOverPlaces(found.lines), context.session, 1, (delta) =>
        restore.push(delta),
      );
    const undo = (fetch = context.session.fetch) =>
      applyRevoke({ changes: [], restore }, { webId: DEMO_WEBID, storage: DEMO_ROOT, fetch });
    return { ...context, restore, clear, undo };
  }

  it("restores just the changes confirmed across several pages, including a lowered role", async () => {
    const { clear, undo, restore, row, holders } = await stale();
    const result = await clear();
    expect(result.removed.sort()).toEqual([file, nested].sort());
    expect(await holders(file)).toContain(`${BOB} viewer`);
    expect(await holders(nested)).toContain(`${BOB} viewer`);
    expect(restore.map((delta) => delta.source).sort()).toEqual(
      [`${file}.acl`, `${nested}.acl`].sort(),
    );
    await undo();
    for (const url of [file, nested]) {
      expect(await holders(url)).toEqual(
        [`${BOB} editor`, `${CAROL} viewer`, `${DEMO_WEBID} manager`].sort(),
      );
    }
    expect(left(await row())).toEqual({ [folder]: [nested, file].sort() });
  });

  it("does not offer to restore a save the server acknowledged without keeping", async () => {
    const { clear, undo, restore, answers, holders } = await stale();
    answers.set(`PUT ${file}.acl`, 204);
    const result = await clear();
    expect(result.failed).toEqual([file]);
    expect(result.removed).toEqual([nested]);
    expect(restore.map((delta) => delta.source)).toEqual([`${nested}.acl`]);
    answers.clear();
    await undo();
    expect(await holders(nested)).toContain(`${BOB} editor`);
    expect(await holders(file)).toContain(`${BOB} editor`);
  });

  it.each([
    "changed rules",
    "changed link",
    "changed system",
  ] as const)("declines to restore a stale copy (%s)", async (kind) => {
    const { clear, undo, restore, answers, session, holders, share } = await stale();
    answers.set(`PUT ${nested}.acl`, 403);
    expect((await clear()).removed).toEqual([file]);
    answers.clear();
    expect(restore).toHaveLength(1);
    if (kind === "changed rules") await share(file, { type: "webid", id: "https://d.example/#me" });
    let saves = 0;
    const observe: typeof globalThis.fetch = async (input, init) => {
      if (init?.method === "PUT") saves++;
      if (kind !== "changed rules" && String(input) === file) {
        const link =
          kind === "changed link"
            ? '<other.acl>; rel="acl"'
            : `<${file}.acl>; rel="http://www.w3.org/ns/solid/acp#accessControl"`;
        return new Response(null, { headers: { link } });
      }
      return session.fetch(input, init);
    };
    await expect(undo(observe)).rejects.toBeInstanceOf(RestoreConflictError);
    expect(saves).toBe(0);
    expect(await holders(file)).toContain(`${BOB} viewer`);
  });
});

describe("finding left-over access", () => {
  it.each([
    ["a person", bob, BOB],
    ["a group", { type: "group", id: TEAM }, TEAM],
    ["the public", { type: "public" }, "public"],
  ] as const)("finds and removes a copy for %s", async (_name, agent, id) => {
    const { session, share, unshare, row, holders } = await setup();
    await share(folder, agent);
    await share(file, { type: "webid", id: CAROL });
    await unshare(folder, agent);
    const found = await row(id);
    expect(left(found)).toEqual({ [folder]: [file] });
    expect(leftOverText(found.lines)).toBe("Left over from sharing Plans");
    expect(leftOverLines(found.lines).flatMap((line) => line.resources.map((r) => r.url))).toEqual([
      file,
    ]);
    const result = await removeLeftOver(found, leftOverPlaces(found.lines), session);
    expect(result).toEqual({ removed: [file], held: [], failed: [], unchanged: [] });
    expect(await holders(file)).toEqual([`${CAROL} viewer`, `${DEMO_WEBID} manager`].sort());
  });

  it("says nothing while the folder still gives the access", async () => {
    const { share, row } = await setup();
    await share(folder, bob);
    await share(file, { type: "webid", id: CAROL });
    const found = await row();
    expect(found.lines.flatMap((line) => line.resources).some((r) => r.url === file)).toBe(true);
    expect(left(found)).toEqual({});
    expect(leftOverText(found.lines)).toBe("");
  });

  it("says nothing about access given on the item itself, and never removes it", async () => {
    const { session, share, row, holders } = await setup();
    await share(file, bob);
    const found = await row();
    expect(left(found)).toEqual({});
    // Even when asked, only copies are taken off.
    expect(await removeLeftOver(found, new Map([[folder, [file]]]), session)).toEqual({
      removed: [],
      held: [],
      failed: [],
      unchanged: [file],
    });
    expect(await holders(file)).toContain(`${BOB} viewer`);
  });

  // Sharing the item too changed nothing in its rules, so the clean-up closed it to Bob.
  it("keeps access given on the item as well, before or after the folder stopped giving it", async () => {
    for (const first of [true, false]) {
      const { session, share, unshare, row, holders } = await setup();
      await share(folder, bob);
      await share(file, { type: "webid", id: CAROL });
      if (first) await share(file, bob);
      await unshare(folder, bob);
      if (!first) await share(file, bob);
      const found = await row();
      await removeLeftOver(found, new Map([[folder, [file]]]), session);
      expect(await holders(file)).toContain(`${BOB} viewer`);
      expect(left(await row())).toEqual({});
    }
  });

  it("says nothing when the folder's rules can't be read", async () => {
    const { answers, share, unshare, row } = await setup();
    await share(folder, bob);
    await share(file, { type: "webid", id: CAROL });
    await unshare(folder, bob);
    answers.set(`${folder}.acl`, 403);
    const found = await row();
    expect(found.lines.flatMap((line) => line.resources).some((r) => r.url === file)).toBe(true);
    expect(left(found)).toEqual({});
  });

  it("finds a copy in a folder and the copy of it further in", async () => {
    const { session, share, unshare, row, holders } = await setup();
    await share(folder, bob);
    await share(sub, { type: "webid", id: CAROL });
    await share(nested, { type: "group", id: TEAM });
    await unshare(folder, bob);
    const found = await row();
    expect(left(found)).toEqual({ [folder]: [sub, nested] });
    // One item for each call: the rest is resumed until all are done.
    expect((await removeLeftOver(found, leftOverPlaces(found.lines), session, 1)).removed).toEqual([
      sub,
      nested,
    ]);
    for (const url of [sub, nested]) expect((await holders(url)).join()).not.toContain(BOB);
  });

  it("takes only what the folder no longer gives when its access was lowered", async () => {
    const { session, share, unshare, row, holders } = await setup();
    await share(folder, bob, "editor");
    await share(file, { type: "webid", id: CAROL });
    await unshare(folder, bob);
    await share(folder, bob);
    const found = await row();
    expect(left(found)).toEqual({ [folder]: [file] });
    const result = await removeLeftOver(found, leftOverPlaces(found.lines), session);
    expect(result).toEqual({ removed: [file], held: [file], failed: [], unchanged: [] });
    expect(await holders(file)).toContain(`${BOB} viewer`);
    expect(cleanUpText({ ...found, name: "Bob" }, result, DEMO_ROOT)).toBe(
      "Left-over access to budget.txt was removed. Bob still has other access to budget.txt.",
    );
  });

  it("reports items that couldn't be saved, a folder that couldn't be read, and later changes", async () => {
    const { answers, session, share, unshare, row, holders } = await setup();
    await share(folder, bob);
    await share(file, { type: "webid", id: CAROL });
    await share(nested, { type: "webid", id: CAROL });
    await unshare(folder, bob);
    const found = await row();
    const places = leftOverPlaces(found.lines);
    answers.set(`PUT ${file}.acl`, 500);
    answers.set(`GET ${sub}`, 500);
    const none = { removed: [], held: [], unchanged: [] };
    expect(await removeLeftOver(found, places, session)).toEqual({
      ...none,
      failed: [nested, file],
    });
    answers.clear();
    answers.set(folder, 500);
    const failed = await removeLeftOver(found, places, session);
    expect(failed).toEqual({ ...none, failed: [nested, file] });
    expect(cleanUpText({ ...found, name: "Bob" }, failed, DEMO_ROOT)).toBe(
      "Left-over access to notes.txt and budget.txt couldn't be removed, so Bob may still have it.",
    );
    expect(await holders(file)).toContain(`${BOB} viewer`);
    answers.clear();
    // Shared again since the page was read: the copies are not left over any more.
    await share(folder, bob);
    const kept = await removeLeftOver(found, places, session);
    expect(kept).toEqual({ ...none, failed: [], unchanged: [nested, file] });
    expect(cleanUpText(found, kept, DEMO_ROOT)).toBe(
      "Nothing was removed from notes.txt and budget.txt, because the sharing there has changed.",
    );
  });
});

describe("copied rules that can't be judged", () => {
  const A = "https://pod.test/a/";
  const B = `${A}b/`;
  const Item = `${B}item.ttl`;
  const acl = (url: string) => `${url}.acl`;
  type Rule = Partial<WalkedAccess["policy"]["grants"][number]> & { from?: string[] };
  async function place(url: string, rules: Rule[], extra: Partial<WalkedAccess> = {}) {
    const { DataFactory, Store } = await import("n3");
    const dataset = new Store();
    const grants = rules.map(({ from = [], ...rule }, index) => {
      // A blank node on the second rule: both forms occur in real documents.
      const node = index ? `b${index}` : `${acl(url)}#r0`;
      for (const source of from)
        dataset.addQuad(
          index ? DataFactory.blankNode(node) : DataFactory.namedNode(node),
          DataFactory.namedNode(MATERIALIZED_FROM),
          DataFactory.namedNode(source),
        );
      return {
        who: [[{ kind: "agent" as const, webId: BOB }]],
        modes: new Set(["read" as const]),
        appliesTo: url.endsWith("/") ? ("members" as const) : ("resource" as const),
        except: [],
        source: { url: acl(url), node },
        ...rule,
      };
    });
    return {
      url,
      isContainer: url.endsWith("/"),
      policy: { grants, denials: [] },
      system: "wac",
      document: acl(url),
      inherited: false,
      dataset,
      ...extra,
    } satisfies WalkedAccess;
  }
  const flagged = (nodes: WalkedAccess[]) =>
    aggregateHoldings(nodes, { webId: DEMO_WEBID, classify: () => undefined })
      .rows.flatMap((row) => row.lines.flatMap((line) => line.resources))
      .filter((r) => r.url === Item && r.leftOver).length > 0;
  const copy: Rule = { from: [acl(A)] };

  it("compares with the item's folder and with every folder the copy came from", async () => {
    const empty = [await place(A, []), await place(B, [])];
    expect(flagged([...empty, await place(Item, [copy])])).toBe(true);
    expect(flagged([...empty, await place(Item, [{ from: [] }, copy])])).toBe(true);
    // Copied through both folders.
    expect(flagged([...empty, await place(Item, [{ from: [acl(B), acl(A)] }])])).toBe(true);
    // Writing includes adding.
    const add: Rule = { ...copy, modes: new Set(["append"]) };
    const writer = await place(B, [{ modes: new Set(["write"]) }]);
    expect(flagged([await place(A, []), writer, await place(Item, [add])])).toBe(false);
    // The folder it came from still gives it, though a nearer one keeps it out.
    expect(flagged([await place(A, [{}]), await place(B, []), await place(Item, [copy])])).toBe(
      false,
    );
    // A rule for the folder alone gives nothing inside it.
    const alone = await place(B, [{ appliesTo: "resource" }]);
    expect(flagged([await place(A, []), alone, await place(Item, [copy])])).toBe(true);
  });

  it("claims nothing about folders it doesn't know, conditions, or other access systems", async () => {
    const [a, b] = [await place(A, []), await place(B, [])];
    const item = await place(Item, [copy]);
    expect(flagged([a, item])).toBe(false);
    expect(flagged([b, item])).toBe(false);
    for (const from of [Item, "https://pod.test/elsewhere/"])
      expect(
        flagged([
          a,
          b,
          await place("https://pod.test/elsewhere/", []),
          await place(Item, [{ from: [acl(from)] }]),
        ]),
      ).toBe(false);
    expect(flagged([a, await place(B, [], { system: "acp" }), item])).toBe(false);
    expect(flagged([a, { ...b, dataset: undefined } as unknown as WalkedAccess, item])).toBe(false);
    expect(flagged([a, b, { ...item, system: "acp" }])).toBe(false);
    expect(flagged([a, b, { ...item, dataset: undefined } as unknown as WalkedAccess])).toBe(false);
    const origin = { kind: "origin" as const, origin: "https://app.example" };
    const conditional: Rule = { who: [[{ kind: "agent", webId: BOB }, origin]] };
    expect(flagged([a, await place(B, [conditional]), item])).toBe(false);
    expect(flagged([a, b, await place(Item, [{ ...copy, ...conditional }])])).toBe(false);
    const signedIn: Rule = { ...copy, who: [[{ kind: "authenticated" }]] };
    expect(flagged([a, b, await place(Item, [signedIn])])).toBe(false);
  });

  it("names several folders, and an item known only by an ID", () => {
    const resource = (url: string, leftOver: string) => ({
      url,
      leftOver,
      isContainer: false,
      modes: ["read" as const],
      inherited: false,
      source: acl(url),
      node: "r",
    });
    const id = `${B}0123456789abcdef.ttl`;
    const row: AgentRow = {
      key: "public",
      kind: "public",
      id: "public",
      lines: [
        {
          key: "k",
          dataType: undefined,
          domainId: "other",
          role: "viewer",
          modes: ["read"],
          inherited: false,
          resources: [resource(Item, B), resource(id, A)],
        },
      ],
    };
    expect(leftOverText(row.lines)).toBe("Left over from sharing a and b");
    expect(
      cleanUpText(row, { removed: [], held: [], failed: [id], unchanged: [] }, "https://pod.test/"),
    ).toBe(
      "Left-over access to an item couldn't be removed, so anyone with the link may still have it.",
    );
  });
});

describe("on the Permissions page", () => {
  configure({ asyncUtilTimeout: 10_000 });
  beforeEach(() => {
    vi.stubGlobal(
      "matchMedia",
      vi.fn(() => ({ matches: false, addEventListener() {}, removeEventListener() {} })),
    );
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(null, { status: 404 })),
    );
    Object.defineProperty(navigator, "onLine", { configurable: true, value: true });
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });
  function Page() {
    const binding = usePermissions();
    return (
      <>
        <output>{binding.status}</output>
        {binding.rows
          .filter((row) => [BOB, CAROL].includes(row.id))
          .map((row) => (
            <PermissionAccessRow
              key={row.key}
              row={row}
              binding={binding}
              storage={DEMO_ROOT}
              view="overview"
              technical={false}
            />
          ))}
        <Toaster />
      </>
    );
  }

  it("keeps a clean-up's only Undo through a lost connection or a failed first save", async () => {
    const { session, answers, share, unshare, holders } = await setup();
    await share(folder, bob);
    await share(file, { type: "webid", id: CAROL });
    await unshare(folder, bob);
    const writes: string[] = [];
    const fetch: typeof globalThis.fetch = (input, init) => {
      if (init?.method === "PUT") writes.push(String(input));
      return session.fetch(input, init);
    };
    mocks.session = { ...session, fetch, subscribe: () => () => {}, displayName: "Alice" };
    render(<Page />);
    fireEvent.click(await screen.findByRole("button", { name: /^Remove left-over access for/ }));
    const undo = await screen.findByRole("button", { name: "Undo" });
    await waitFor(() => expect(screen.queryByText(/Left over from sharing/)).toBeNull());
    Object.defineProperty(navigator, "onLine", { configurable: true, value: false });
    fireEvent.click(undo);
    await screen.findByText("You're offline. Connect and try again.");
    expect(writes).toEqual([`${file}.acl`]);
    Object.defineProperty(navigator, "onLine", { configurable: true, value: true });
    answers.set(`PUT ${file}.acl`, 503);
    fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
    await screen.findByText("Couldn't restore access. Try again.");
    expect(await holders(file)).not.toContain(`${BOB} viewer`);
    expect(writes).toHaveLength(2);
    answers.clear();
    const retry = await screen.findByRole("button", { name: "Undo" });
    expect(retry.closest(`.${BUTTON_ONLY_TOAST}`)).toBeTruthy();
    fireEvent.click(retry);
    await screen.findByText("Access restored");
    expect(writes).toHaveLength(3);
    expect(await holders(file)).toContain(`${BOB} viewer`);
  });

  it("keeps Undo for the saved part of a clean-up and retries only what could not be restored", async () => {
    const { session, share, unshare, holders } = await setup();
    await share(folder, bob);
    for (const url of [file, nested]) await share(url, { type: "webid", id: CAROL });
    await unshare(folder, bob);
    const writes: string[] = [];
    const fetch: typeof globalThis.fetch = (input, init) => {
      if (init?.method === "PUT") {
        writes.push(String(input));
        if (writes.length === 4) return Promise.resolve(new Response(null, { status: 403 }));
      }
      return session.fetch(input, init);
    };
    mocks.session = { ...session, fetch, subscribe: () => () => {}, displayName: "Alice" };
    render(<Page />);
    fireEvent.click(await screen.findByRole("button", { name: /^Remove left-over access for/ }));
    const undo = await screen.findByRole("button", { name: "Undo" });
    await waitFor(() => expect(screen.queryByText(/Left over from sharing/)).toBeNull());
    expect(writes).toHaveLength(2);
    fireEvent.click(undo);
    const again = await screen.findByRole("button", { name: "Undo remaining" });
    expect(again.closest(`.${BUTTON_ONLY_TOAST}`)).toBeTruthy();
    expect(writes).toHaveLength(4);
    fireEvent.click(again);
    await screen.findByText("Access restored");
    expect(writes).toHaveLength(5);
    expect(writes[4]).toBe(writes[3]);
    for (const url of [file, nested]) expect(await holders(url)).toContain(`${BOB} viewer`);
  });

  it.each([
    "during removal",
    "before",
    "during",
  ] as const)("stops a clean-up or its Undo on account change (%s)", async (when) => {
    const { session, share, unshare, holders } = await setup();
    await share(folder, bob);
    await share(file, { type: "webid", id: CAROL });
    await unshare(folder, bob);
    const pause = Promise.withResolvers<void>();
    const reading = Promise.withResolvers<void>();
    let checking = false;
    const saves: string[] = [];
    const fetch: typeof globalThis.fetch = async (input, init) => {
      if (init?.method === "PUT") saves.push(String(input));
      if (checking && String(input) === `${file}.acl` && (init?.method ?? "GET") === "GET") {
        checking = false;
        reading.resolve();
        await pause.promise;
      }
      return session.fetch(input, init);
    };
    const owner = { ...session, fetch, subscribe: () => () => {}, displayName: "Alice" };
    mocks.session = owner;
    const view = render(<Page />);
    const remove = await screen.findByRole("button", { name: /^Remove left-over access for/ });
    checking = when === "during removal";
    fireEvent.click(remove);
    if (when === "during removal") {
      await reading.promise;
      mocks.session = { ...owner, webId: CAROL };
      view.rerender(<Page />);
      pause.resolve();
      expect(await screen.findByText("Your account changed. Check access again.")).toBeTruthy();
      expect(saves).toEqual([]);
      expect(await holders(file)).toContain(`${BOB} viewer`);
      return;
    }
    const undo = await screen.findByRole("button", { name: "Undo" });
    await waitFor(() => expect(screen.queryByText(/Left over from sharing/)).toBeNull());
    if (when === "during") {
      checking = true;
      fireEvent.click(undo);
      await reading.promise;
    }
    mocks.session = { ...owner, webId: CAROL };
    view.rerender(<Page />);
    pause.resolve();
    if (when === "before") fireEvent.click(undo);
    expect(await screen.findByText("Your account changed. Check access again.")).toBeTruthy();
    expect(saves).toEqual([`${file}.acl`]);
    expect(await holders(file)).not.toContain(`${BOB} viewer`);
  });

  it("says what is left over, removes it on one press, and says when that failed", async () => {
    const { answers, session, share, unshare, holders } = await setup();
    await share(folder, bob);
    await share(file, { type: "webid", id: CAROL });
    await unshare(folder, bob);
    mocks.session = { ...session, subscribe: () => () => {}, displayName: "Alice" };
    render(<Page />);
    expect(
      await screen.findByText(
        "Left over from sharing Plans: access to budget.txt. Keep it if you still want to share this.",
      ),
    ).toBeTruthy();
    // One notice, for Bob: Carol's access was given on the file itself.
    const button = screen.getByRole("button", { name: /^Remove left-over access for/ });
    // Nothing goes without a press.
    expect(await holders(file)).toContain(`${BOB} viewer`);

    answers.set(`PUT ${file}.acl`, 500);
    fireEvent.click(button);
    fireEvent.click(button);
    expect(
      await screen.findByText(/^Left-over access to budget\.txt couldn't be removed, so .* it\.$/),
    ).toBeTruthy();
    expect(await holders(file)).toContain(`${BOB} viewer`);

    answers.clear();
    await waitFor(() => {
      expect(
        screen
          .getByRole("button", { name: button.getAttribute("aria-label") as string })
          .getAttribute("aria-disabled"),
      ).toBeNull();
    });
    fireEvent.click(screen.getByRole("button", { name: /^Remove left-over access for/ }));
    expect(await screen.findByText("Left-over access to budget.txt was removed.")).toBeTruthy();
    await waitFor(() => expect(screen.queryByText(/Left over from sharing/)).toBeNull());
    expect(await holders(file)).toEqual([`${CAROL} viewer`, `${DEMO_WEBID} manager`].sort());
    const undo = screen.getByRole("button", { name: "Undo" });
    expect(undo.closest(`.${BUTTON_ONLY_TOAST}`)).toBeTruthy();
    fireEvent.click(undo);
    expect(await screen.findByText("Access restored")).toBeTruthy();
    expect(await holders(file)).toEqual(
      [`${BOB} viewer`, `${CAROL} viewer`, `${DEMO_WEBID} manager`].sort(),
    );
    expect(
      await screen.findByRole("button", { name: /^Remove left-over access for/ }),
    ).toBeTruthy();
  });
});
