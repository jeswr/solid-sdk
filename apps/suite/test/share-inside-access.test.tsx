// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
// Removing or lowering access on a folder also changes the copies of it on items inside.
import { addGrant, readGrants } from "@jeswr/pod-access/roles";
import { createMemoryCache } from "@jeswr/storage-capabilities/cache";
import { createPodClient } from "@jeswr/storage-client";
import { GroupDirectory } from "@jeswr/suite-groups";
import { Toaster } from "@jeswr/suite-ui";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  cleanup,
  configure,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "../../../packages/suite-ui/node_modules/@testing-library/react";
import { narrowedContents } from "../src/apps/drive/components/share-scoped";
import { applyScopedSharing, loadScopedSharing } from "../src/apps/drive/lib/sharing/adapter";
import { DriveSharingAdapter } from "../src/apps/drive/lib/sharing/share-adapter";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { buildDemoSeed, DEMO_ROOT, DEMO_WEBID } from "../src/lib/demo-pod/seed";
import { ShareDialog, type ShareDialogProps } from "../src/shell/share";
import { clearInside, insideNotice } from "../src/shell/share/inside-access";
import { ShareError, type SharingAdapter } from "../src/shell/share/types";
import { VerifiedWacSharingAdapter } from "../src/shell/share/verified-wac-adapter";
import { wacShareCapabilities } from "../src/shell/share/wac-adapter";

const BOB = "https://pod.example/bob/profile/card#me";
const CAROL = "https://pod.example/carol/profile/card#me";
const folder = `${DEMO_ROOT}drive/Shared folder/`.replace(" ", "%20");
const file = `${folder}plan.txt`;
const direct = `${folder}minutes.txt`;
const signal = () => new AbortController().signal;

async function setup() {
  const pod = createDemoPod({
    root: DEMO_ROOT,
    seed: await buildDemoSeed(Date.now(), { calendar: false }),
  });
  for (const url of [file, direct])
    expect(
      (
        await pod.fetch(url, {
          method: "PUT",
          headers: { "content-type": "text/plain" },
          body: "text",
        })
      ).ok,
    ).toBe(true);
  const session = {
    mode: "demo" as const,
    storageUrl: DEMO_ROOT,
    fetch: pod.fetch,
    webId: DEMO_WEBID,
  };
  const share = async (url: string, webId: string, role: "viewer" | "editor" | null) => {
    const adapter = new DriveSharingAdapter(session);
    await adapter.load(url, signal());
    await adapter.setPerson(url, webId, role);
  };
  const agents = async (url: string) =>
    (await readGrants(url, { fetch: pod.fetch, root: DEMO_ROOT })).grants
      .map((grant) => ("id" in grant.agent ? grant.agent.id : grant.agent.type))
      .sort();
  return { pod, session, share, agents };
}
function open(props: Partial<ShareDialogProps> & Pick<ShareDialogProps, "adapter">) {
  return render(
    <>
      <ShareDialog
        open
        onOpenChange={vi.fn()}
        caps={wacShareCapabilities}
        url={folder}
        name="Shared folder"
        kind="folder"
        suiteHref="https://suite.example/drive"
        {...props}
      />
      <Toaster />
    </>,
  );
}
async function removePerson(webId: string) {
  const row = await screen.findByRole("listitem", { name: webId });
  fireEvent.keyDown(within(row).getByRole("combobox"), { key: "ArrowDown" });
  fireEvent.click(await screen.findByRole("option", { name: "Remove access" }));
}
// Each step reads and writes a whole pod, which takes longer than a second on a busy machine.
configure({ asyncUtilTimeout: 10_000 });
beforeEach(() => {
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({ matches: false, addEventListener() {}, removeEventListener() {} })),
  );
  window.HTMLElement.prototype.scrollIntoView = vi.fn();
  window.HTMLElement.prototype.hasPointerCapture = () => false;
  window.HTMLElement.prototype.setPointerCapture = () => {};
  window.HTMLElement.prototype.releasePointerCapture = () => {};
  Object.defineProperty(navigator, "onLine", { configurable: true, value: true });
});
afterEach(cleanup);

it("removing a person from a folder removes the access items inside took from it", async () => {
  const { session, share, agents } = await setup();
  await share(folder, BOB, "viewer");
  // Sharing an item on its own gives it an access document with the folder's people in it.
  await share(file, CAROL, "viewer");
  expect(await agents(file)).toContain(BOB);
  open({ adapter: new DriveSharingAdapter(session) });
  await removePerson(BOB);
  expect(
    await screen.findByText(`Access for ${BOB} was also removed from 1 item inside.`),
  ).toBeTruthy();
  expect(await agents(file)).toEqual([DEMO_WEBID, CAROL].sort());
  // Undo gives the folder back; the item's own sharing is the owner's to give again.
  fireEvent.click(screen.getByRole("button", { name: "Undo" }));
  expect(await screen.findByText(/has access again\./)).toBeTruthy();
  expect(await agents(folder)).toContain(BOB);
  expect(await agents(file)).not.toContain(BOB);
});

it("keeps access given directly on an item inside, and names the item", async () => {
  const { session, share, agents } = await setup();
  await share(direct, BOB, "viewer");
  await share(folder, BOB, "viewer");
  open({ adapter: new DriveSharingAdapter(session) });
  await removePerson(BOB);
  expect(
    await screen.findByText(/still has access to 1 item inside: minutes\.txt\. Open its sharing/),
  ).toBeTruthy();
  expect(await agents(direct)).toContain(BOB);
  expect(await agents(folder)).not.toContain(BOB);
});

it("removing a group from a folder removes the access items inside took from it", async () => {
  const { pod, session, share, agents } = await setup();
  const { storage } = await createPodClient({
    storage: DEMO_ROOT,
    fetch: pod.fetch,
    capabilities: createMemoryCache(),
  });
  const directory = new GroupDirectory(
    { storage, fetch: pod.fetch, webId: DEMO_WEBID },
    vi.fn().mockResolvedValue({ delivered: true, inbox: null }),
  );
  const group = await directory.create("Book club", [BOB]);
  await addGrant(
    [folder],
    { agent: { type: "group", id: group.id }, role: "viewer", inherited: false, source: "" },
    { fetch: pod.fetch, root: DEMO_ROOT, webId: DEMO_WEBID, kind: "folder" },
  );
  await share(file, CAROL, "viewer");
  expect(await agents(file)).toContain(group.id);
  open({ adapter: new DriveSharingAdapter(session), groupSession: session });
  const remove = await screen.findByRole("button", { name: "Remove group access" });
  await waitFor(() => expect((remove as HTMLButtonElement).disabled).toBe(false));
  // What follows the removal fails: the group is off the folder all the same.
  vi.spyOn(GroupDirectory.prototype, "retract").mockRejectedValueOnce(new Error("offline"));
  fireEvent.click(remove);
  expect(
    await screen.findByText("Access for Book club was also removed from 1 item inside."),
  ).toBeTruthy();
  expect(await agents(file)).toEqual([DEMO_WEBID, CAROL].sort());
});

it("restricting a folder's link, or lowering a role, follows on items inside", async () => {
  const { session, share, agents } = await setup();
  const adapter = new VerifiedWacSharingAdapter(session);
  await adapter.load(folder, signal());
  await adapter.setGeneral(folder, { mode: "link", role: "viewer" });
  await adapter.setPerson(folder, BOB, "editor");
  await share(file, CAROL, "viewer");
  expect(await agents(file)).toContain("public");
  open({ adapter });
  const row = await screen.findByRole("listitem", { name: BOB });
  fireEvent.keyDown(within(row).getByRole("combobox"), { key: "ArrowDown" });
  fireEvent.click(await screen.findByRole("option", { name: "Viewer" }));
  expect(
    await screen.findByText(`Access for ${BOB} was also reduced on 1 item inside.`),
  ).toBeTruthy();
  await waitFor(() =>
    expect(
      (screen.getByRole("combobox", { name: "General access" }) as HTMLButtonElement).disabled,
    ).toBe(false),
  );
  fireEvent.keyDown(screen.getByRole("combobox", { name: "General access" }), {
    key: "ArrowDown",
  });
  fireEvent.click(await screen.findByRole("option", { name: "Restricted" }));
  expect(
    await screen.findByText("Access for anyone with the link was also removed from 1 item inside."),
  ).toBeTruthy();
  expect(await agents(file)).toEqual([DEMO_WEBID, CAROL, BOB].sort());
  const grants = await readGrants(file, { fetch: session.fetch, root: DEMO_ROOT });
  expect(grants.grants.find((g) => "id" in g.agent && g.agent.id === BOB)?.role).toBe("viewer");
});

it("stops at its limit and goes on when asked", async () => {
  const { session, share, agents } = await setup();
  await share(folder, BOB, "viewer");
  for (const url of [direct, file]) await share(url, CAROL, "viewer");
  class Limited extends DriveSharingAdapter {
    override clearInside(...[url, agent, opts]: Parameters<DriveSharingAdapter["clearInside"]>) {
      return clearInside([url], agent, session, { ...opts, limit: 1 });
    }
  }
  open({ adapter: new Limited(session) });
  await removePerson(BOB);
  expect(await screen.findByText(/There are more items inside to check/)).toBeTruthy();
  expect(await agents(file)).toContain(BOB);
  fireEvent.click(screen.getByRole("button", { name: "Check more items" }));
  expect(
    await screen.findByText(`Access for ${BOB} was also removed from 2 items inside.`),
  ).toBeTruthy();
  expect(await agents(file)).not.toContain(BOB);
});

it("says when items inside couldn't be checked, also after the dialog has closed", async () => {
  const { session, share } = await setup();
  await share(folder, BOB, "viewer");
  let fail: (error: Error) => void = () => {};
  class Failing extends DriveSharingAdapter {
    override clearInside() {
      return new Promise<never>((_, reject) => {
        fail = reject;
      });
    }
  }
  const props = { adapter: new Failing(session) };
  const view = open(props);
  await removePerson(BOB);
  expect(await screen.findByText(/^Checking items inside/)).toBeTruthy();
  view.rerender(<Toaster />);
  fail(new Error("offline"));
  expect(await screen.findByText(/Items inside couldn't be checked/)).toBeTruthy();
});

it("looks through the folder an adapter names when the item isn't one itself", async () => {
  const url = "https://pod.example/alice/tasks/home.ttl";
  let people = [
    { webId: DEMO_WEBID, role: "owner" as const },
    { webId: BOB, role: "viewer" as const },
  ];
  const clear = vi.fn(async () => ({ changed: [file], remaining: [], unchecked: [] }));
  const adapter: SharingAdapter = {
    contents: "https://pod.example/alice/tasks/home/",
    load: async () => ({ people, general: { mode: "restricted" }, canManage: true }),
    setPerson: async () => {
      people = people.slice(0, 1);
    },
    setGeneral: async () => {},
    clearInside: clear,
  };
  open({ adapter, url });
  await removePerson(BOB);
  await screen.findByText(`Access for ${BOB} was also removed from 1 item inside.`);
  expect(clear).toHaveBeenCalledWith(
    adapter.contents,
    { type: "webid", id: BOB },
    expect.anything(),
  );
});

/** Drive sharing whose reads and writes can be made to fail. */
class Flaky extends DriveSharingAdapter {
  offline = false;
  refuse = false;
  override load(...args: Parameters<DriveSharingAdapter["load"]>) {
    return this.offline ? Promise.reject(new Error("offline")) : super.load(...args);
  }
  override async setPerson(...args: Parameters<DriveSharingAdapter["setPerson"]>) {
    if (this.refuse) throw new ShareError("network");
    await super.setPerson(...args);
  }
}

it("follows on items inside when the sharing can't be loaded after a removal", async () => {
  const { session, share, agents } = await setup();
  await share(folder, BOB, "viewer");
  await share(file, CAROL, "viewer");
  class Dropping extends Flaky {
    override async setPerson(...args: Parameters<DriveSharingAdapter["setPerson"]>) {
      await super.setPerson(...args);
      this.offline = true;
    }
  }
  open({ adapter: new Dropping(session) });
  await removePerson(BOB);
  expect(
    await screen.findByText(`Access for ${BOB} was also removed from 1 item inside.`),
  ).toBeTruthy();
  expect(await agents(file)).not.toContain(BOB);
});

it("follows on items inside when a removal was saved but its answer was lost", async () => {
  const { session, share, agents } = await setup();
  await share(folder, BOB, "viewer");
  await share(file, CAROL, "viewer");
  class Lost extends Flaky {
    override async setPerson(...args: Parameters<DriveSharingAdapter["setPerson"]>) {
      await super.setPerson(...args);
      throw new ShareError("network");
    }
  }
  open({ adapter: new Lost(session) });
  await removePerson(BOB);
  expect(
    await screen.findByText(`Access for ${BOB} was also removed from 1 item inside.`),
  ).toBeTruthy();
  expect(await agents(file)).not.toContain(BOB);
});

it("says when it isn't known whether a removal was saved, and checks when asked", async () => {
  const { session, share, agents } = await setup();
  await share(folder, BOB, "viewer");
  await share(file, CAROL, "viewer");
  const adapter = new Flaky(session);
  open({ adapter });
  await screen.findByRole("listitem", { name: BOB });
  adapter.offline = true;
  adapter.refuse = true;
  await removePerson(BOB);
  expect(await screen.findByText(/Items inside couldn't be checked/)).toBeTruthy();
  // The removal went through after all.
  await share(folder, BOB, null);
  fireEvent.click(screen.getByRole("button", { name: "Check again" }));
  expect(
    await screen.findByText(`Access for ${BOB} was also removed from 1 item inside.`),
  ).toBeTruthy();
  expect(await agents(file)).not.toContain(BOB);
});

it("keeps saying what is left inside when giving the access back fails", async () => {
  const { session, share } = await setup();
  await share(direct, BOB, "viewer");
  await share(folder, BOB, "viewer");
  const adapter = new Flaky(session);
  open({ adapter });
  await removePerson(BOB);
  await screen.findByText(/still has access to 1 item inside/);
  adapter.refuse = true;
  fireEvent.click(screen.getByRole("button", { name: "Undo" }));
  expect(await screen.findByText("Can't reach your storage. Try again.")).toBeTruthy();
  expect(screen.getByText(/still has access to 1 item inside/)).toBeTruthy();
});

it("words what is left", () => {
  const none = { changed: [], remaining: [], unchecked: [] };
  expect(insideNotice("Bo", none)).toBeUndefined();
  expect(insideNotice("Bo", { ...none, remaining: [file] }, true)).toBeUndefined();
  expect(
    insideNotice("anyone with the link", {
      ...none,
      remaining: [1, 2, 3, 4].map((n) => `${folder}${n}`),
      unchecked: [file],
    }),
  ).toEqual({
    attention: true,
    text: "Anyone with the link still has access to 4 items inside: 1, 2, 3 and 1 more. Open each item's sharing to change it. 1 item inside couldn't be checked, so anyone with the link may still have access there. Check Permissions.",
  });
});

// The folder itself was counted as "1 item inside".
it("gives no count when a whole folder couldn't be checked", () => {
  const none = { changed: [], remaining: [], unchecked: [folder] };
  expect(insideNotice("Bo", none)?.text).toBe(
    "Some items inside couldn't be checked, so Bo may still have access there. Check Permissions.",
  );
});

it("finds whose access to a folder's contents went down in the per-scope editor", async () => {
  const { session, share } = await setup();
  await share(folder, BOB, "editor");
  const before = await loadScopedSharing(session, folder);
  const { snapshot: after } = await applyScopedSharing(session, before, {
    folder: before.folder,
    contents: {
      ...before.contents,
      people: before.contents.people.map((p) => (p.webId === BOB ? { ...p, role: "viewer" } : p)),
    },
  });
  expect(narrowedContents(before, after)).toEqual([
    { agent: { type: "webid", id: BOB }, reduced: true },
  ]);
  expect(narrowedContents(after, before)).toEqual([]);
});
