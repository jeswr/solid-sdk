// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
// The sharing dialog looks each account up before access is given, and names groups with access.
import { addGrant, readGrants } from "@jeswr/pod-access/roles";
import { createMemoryCache } from "@jeswr/storage-capabilities/cache";
import { createPodClient } from "@jeswr/storage-client";
import { GroupDirectory } from "@jeswr/suite-groups";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  configure,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "../../../packages/suite-ui/node_modules/@testing-library/react";
import { ShareNote } from "../src/apps/notes/components/share-note";
import type { StoredNote } from "../src/apps/notes/lib/model/store";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { buildDemoSeed, DEMO_ROOT, DEMO_WEBID } from "../src/lib/demo-pod/seed";
import { SessionContext } from "../src/lib/session/shell-pod-session";
import type { PodSession } from "../src/lib/session/types";
import { ShareDialog, type ShareDialogProps } from "../src/shell/share";
import { MemorySharingAdapter } from "../src/shell/share/memory-adapter";
import { wacShareCapabilities } from "../src/shell/share/wac-adapter";

// The dialog asks the open Notes which other notes show the same picture; there are none here.
vi.mock("../src/apps/notes/state/notes-context", () => ({ useNotesContext: () => ({}) }));

const OWNER = "https://pod.example/ash/profile/card#me";
const SAGE = "https://people.example/sage/card#me";
const url = "https://pod.example/ash/notes/plan";

const document = (body: string) =>
  new Response(body, { headers: { "content-type": "text/turtle" } });
const sage = () => document(`<${SAGE}> <http://xmlns.com/foaf/0.1/name> "Sage Brook" .`);

function open(publicFetch: typeof fetch, props: Partial<ShareDialogProps> = {}) {
  const adapter = new MemorySharingAdapter(
    {
      people: [{ webId: OWNER, name: "Ash", role: "owner" }],
      general: { mode: "restricted" },
      canManage: true,
    },
    0,
  );
  const authenticated = vi.fn();
  const session = {
    mode: "solid",
    webId: OWNER,
    storageUrl: "https://pod.example/ash/",
    displayName: "Ash",
    fetch: authenticated,
    publicFetch,
  } as unknown as PodSession;
  render(
    <SessionContext.Provider
      value={{
        status: "ready",
        session,
        extension: { status: "absent" } as never,
        connectExtension: async () => {},
      }}
    >
      <ShareDialog
        open
        onOpenChange={vi.fn()}
        adapter={adapter}
        caps={wacShareCapabilities}
        url={url}
        name="Plan"
        kind="document"
        suiteHref="https://suite.example/plan"
        {...props}
      />
    </SessionContext.Provider>,
  );
  const people = async () =>
    (await adapter.load(url, new AbortController().signal)).people.map((person) => person.webId);
  return { people, authenticated };
}
async function enter(webId: string) {
  const picker = await screen.findByRole("combobox", { name: "Add people" });
  fireEvent.change(picker, { target: { value: webId } });
  fireEvent.keyDown(picker, { key: "Enter" });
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

it("shows the name on an entered account's profile, read without credentials", async () => {
  const publicFetch = vi.fn<typeof fetch>(async () => sage());
  const { people, authenticated } = open(publicFetch);
  await enter(SAGE);
  expect(await screen.findByText("Sage Brook")).toBeTruthy();
  expect(screen.getByText(`Account ID: ${SAGE}`)).toBeTruthy();
  expect(publicFetch.mock.calls[0]?.[1]).toMatchObject({ credentials: "omit" });
  // The viewer's own contacts are read as the viewer; someone else's profile never is.
  expect(authenticated.mock.calls.map(([input]) => String(input))).not.toContainEqual(
    expect.stringContaining("people.example"),
  );
  fireEvent.click(screen.getByRole("button", { name: "Share" }));
  await waitFor(async () => expect(await people()).toContain(SAGE));
});

it("gives access only to who was entered when Add was pressed", async () => {
  const answer = Promise.withResolvers<Response>();
  const bob = "https://people.example/bob/card#me";
  const publicFetch = vi.fn<typeof fetch>(async (input) =>
    String(input).includes("sage")
      ? answer.promise
      : document(`<${bob}> <http://xmlns.com/foaf/0.1/name> "Bob Meadow" .`),
  );
  const { people } = open(publicFetch);
  const picker = await screen.findByRole("combobox", { name: "Add people" });
  fireEvent.change(picker, { target: { value: SAGE } });
  fireEvent.click(screen.getByRole("button", { name: "Share" }));
  expect(await screen.findByText("Checking the account…")).toBeTruthy();
  fireEvent.change(picker, { target: { value: bob } });
  answer.resolve(sage());
  await waitFor(async () => expect(await people()).toContain(SAGE));
  await act(async () => {});
  expect(await people()).toEqual([OWNER, SAGE]);
  expect((picker as HTMLInputElement).value).toBe(bob);
});

it("asks again when an address that wasn't found is typed once more", async () => {
  const { people } = open(vi.fn<typeof fetch>(async () => new Response("", { status: 404 })));
  await enter(SAGE);
  await screen.findByRole("alert");
  fireEvent.change(await screen.findByRole("combobox", { name: "Add people" }), {
    target: { value: SAGE },
  });
  fireEvent.click(screen.getByRole("button", { name: "Share" }));
  await act(async () => {});
  expect(await people()).toEqual([OWNER]);
  fireEvent.click(screen.getByRole("button", { name: "Share anyway" }));
  await waitFor(async () => expect(await people()).toContain(SAGE));
});

it.each([
  ["there is no document", async () => new Response("", { status: 404 })],
  ["the document is about someone else", async () => sage()],
])("asks before giving access when %s", async (_case, respond) => {
  const { people } = open(vi.fn<typeof fetch>(respond));
  const typo = "https://people.example/sage/card#mee";
  await enter(typo);
  // Pressed before the look-up settles: it waits, then stops at the warning.
  fireEvent.click(screen.getByRole("button", { name: "Share" }));
  const warning = await screen.findByRole("alert");
  expect(warning.textContent).toContain("Couldn't find an account at:");
  expect(warning.textContent).toContain(typo);
  expect(await people()).toEqual([OWNER]);
  fireEvent.click(screen.getByRole("button", { name: "Share anyway" }));
  await waitFor(async () => expect(await people()).toContain(typo));
  expect(screen.queryByText("Couldn't find an account at:")).toBeNull();
});

it("waits for the look-up, then gives access to an account that exists", async () => {
  let answer: (response: Response) => void = () => {};
  const { people } = open(
    vi.fn<typeof fetch>(
      () =>
        new Promise<Response>((resolve) => {
          answer = resolve;
        }),
    ),
  );
  await enter(SAGE);
  fireEvent.click(screen.getByRole("button", { name: "Share" }));
  expect(await screen.findByText("Checking the account…")).toBeTruthy();
  expect(await people()).toEqual([OWNER]);
  await act(async () => answer(sage()));
  await waitFor(async () => expect(await people()).toContain(SAGE));
});

it("does not question an account chosen from contacts", async () => {
  const { people } = open(
    vi.fn<typeof fetch>(async () => new Response("", { status: 404 })),
    { contacts: [{ webId: SAGE, displayName: "Sage" }] },
  );
  await enter(SAGE);
  fireEvent.click(screen.getByRole("button", { name: "Share" }));
  await waitFor(async () => expect(await people()).toContain(SAGE));
});

it("names a group that can open a note and lets the owner remove it", async () => {
  const pod = createDemoPod({
    root: DEMO_ROOT,
    seed: await buildDemoSeed(Date.now(), { calendar: false }),
  });
  const note = `${DEMO_ROOT}notes/group-note.ttl`;
  const created = await pod.fetch(note, {
    method: "PUT",
    headers: { "content-type": "text/turtle" },
    body: "",
  });
  expect(created.ok).toBe(true);
  const { storage } = await createPodClient({
    storage: DEMO_ROOT,
    fetch: pod.fetch,
    capabilities: createMemoryCache(),
  });
  const group = await new GroupDirectory(
    { storage, fetch: pod.fetch, webId: DEMO_WEBID },
    vi.fn().mockResolvedValue({ delivered: true, inbox: null }),
  ).create("Book club", [SAGE]);
  const session = {
    mode: "demo",
    storageUrl: DEMO_ROOT,
    fetch: pod.fetch,
    webId: DEMO_WEBID,
  } as unknown as PodSession;
  const stored = {
    url: note,
    title: "Reading list",
    body: "<p>Books</p>",
    revisions: [],
  } as unknown as StoredNote;
  const view = render(<ShareNote note={stored} session={session} onClose={vi.fn()} />);
  await screen.findByText("People with access");
  // Notes can't be shared with a group from here, so without one there is nothing to show.
  expect(screen.queryByRole("region", { name: "Group sharing" })).toBeNull();
  view.unmount();
  await addGrant(
    [note],
    { agent: { type: "group", id: group.id }, role: "viewer", inherited: false, source: "" },
    { fetch: pod.fetch, root: DEMO_ROOT, webId: DEMO_WEBID, kind: "resource" },
  );
  render(<ShareNote note={stored} session={session} onClose={vi.fn()} />);
  const row = within(await screen.findByRole("listitem", { name: "Book club" }));
  expect(row.getByText("Viewer")).toBeTruthy();
  expect(row.queryByText(group.id)).toBeNull();
  expect(screen.queryByRole("combobox", { name: "Add groups" })).toBeNull();
  const remove = screen.getByRole("button", { name: "Remove group access" });
  await waitFor(() => expect((remove as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(remove);
  await waitFor(async () => {
    const { grants } = await readGrants(note, { fetch: pod.fetch, root: DEMO_ROOT });
    expect(grants.some((grant) => grant.agent.type === "group")).toBe(false);
  });
  await waitFor(() => expect(screen.queryByRole("listitem", { name: "Book club" })).toBeNull());
});
