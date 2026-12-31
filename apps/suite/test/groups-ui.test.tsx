// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// @vitest-environment jsdom

import { readGrants, removeGrant } from "@jeswr/pod-access/roles";
import {
  GROUP_UNSAFE,
  GROUP_UNSUPPORTED,
  GROUPS_UNVERIFIED,
  type GroupDirectory,
  type UnreadableGroup,
  type UnverifiedFolder,
} from "@jeswr/suite-groups";
import { PeoplePicker, type SharingPerson } from "@jeswr/suite-ui";
import { type ComponentProps, useRef, useState } from "react";
import { afterEach, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "../../../packages/suite-ui/node_modules/@testing-library/react";
import { groupDirectory } from "../src/shell/groups/client";
import { familySpaces } from "../src/shell/groups/family-spaces";
import { foreignFiles, removeForeignFile } from "../src/shell/groups/foreign-files";
import {
  GroupRemovalContext,
  GroupSharing,
  type GroupSharingHandle,
} from "../src/shell/groups/group-sharing";
import { GroupsSettings } from "../src/shell/groups/groups-settings";
import { AccountsContext } from "../src/shell/session/accounts-context";
import type { AccountsContextValue } from "../src/shell/session/accounts-provider";
import { SAVE_RELOAD_TIMEOUT_MS, SAVE_WRITE_TIMEOUT_MS } from "../src/shell/share/bounded";

vi.mock("../src/shell/groups/client", () => ({ groupDirectory: vi.fn() }));
vi.mock("../src/shell/groups/family-spaces", () => ({ familySpaces: vi.fn(() => []) }));
vi.mock("../src/shell/groups/foreign-files", () => ({
  foreignFiles: vi.fn(async () => []),
  removeForeignFile: vi.fn(async () => {}),
}));
vi.mock("../src/apps/contacts/lib/model/discovery", () => ({
  discoverContacts: async () => {
    throw new Error("Unavailable");
  },
}));
vi.mock("@jeswr/pod-access/roles", () => ({
  readGrants: vi.fn(),
  removeGrant: vi.fn(),
  removeCopiedGrants: vi.fn(),
}));
// jsdom has none, and the options menu measures its button.
vi.stubGlobal(
  "ResizeObserver",
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
);
afterEach(() => {
  cleanup();
  shareResults.length = 0;
});
const shareResults: { complete: boolean; members: string[] }[] = [];
/** The share dialog's half of group sharing: one picker, one role and one button drive it. */
function GroupSharingHost(props: ComponentProps<typeof GroupSharing>) {
  const handle = useRef<GroupSharingHandle>(null);
  const [groups, setGroups] = useState<SharingPerson[]>([]);
  const [selected, setSelected] = useState<SharingPerson[]>([]);
  const [query, setQuery] = useState("");
  const [role, setRole] = useState<"viewer" | "editor">("viewer");
  return (
    <>
      <fieldset disabled={!groups.length}>
        <PeoplePicker
          label="Add groups"
          contacts={{ people: groups, state: { kind: "ready" } }}
          value={selected}
          onChange={setSelected}
          query={query}
          onQueryChange={setQuery}
          useProfile={() => ({ loading: false })}
        />
        <label>
          Group role
          <select
            value={role}
            onChange={(event) => setRole(event.target.value as "viewer" | "editor")}
          >
            <option value="viewer">Viewer</option>
            <option value="editor">Editor</option>
          </select>
        </label>
        <button
          type="button"
          disabled={!selected.length}
          onClick={() =>
            void handle.current
              ?.share(
                selected.map((group) => group.webId),
                role,
              )
              .then((result) => shareResults.push(result))
          }
        >
          Share with group
        </button>
      </fieldset>
      <GroupSharing {...props} ref={handle} onChoices={setGroups} />
    </>
  );
}
const root = "https://pod.example/";
const session = { webId: `${root}profile#me`, storageUrl: root, fetch: vi.fn() };
const account = { id: "demo", name: "Alice", webId: session.webId, storageUrl: root, kind: "demo" };
const context = {
  active: account,
  fetch: session.fetch,
  isActiveAccount: () => true,
} as unknown as AccountsContextValue;
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
async function chooseDelete(row: HTMLElement, name: string) {
  const menu = within(row).getByRole("button", { name: `Options for ${name}` });
  fireEvent.keyDown(menu, { key: "Enter" });
  fireEvent.click(await screen.findByRole("menuitem", { name: "Delete" }));
}
function setup() {
  vi.mocked(readGrants).mockClear();
  const groups = [
    {
      id: `${root}groups/family.ttl#this`,
      name: "Family",
      members: ["https://bob.example/#me"],
      family: true,
    },
  ];
  const directory = {
    container: `${root}groups/`,
    list: vi.fn(async () => [...groups]),
    unreadable: [] as UnreadableGroup[],
    listing: async () => ({ groups: await directory.list(), unreadable: directory.unreadable }),
    create: vi.fn(async (name: string, members: string[]) => {
      const group = { id: `${root}groups/new.ttl#this`, name, members, family: false };
      groups.push(group);
      return group;
    }),
    grants: vi.fn(async (group: string) => ({ group, resources: [`${root}drive/notes.md`] })),
    delete: vi.fn(async () => {
      groups.pop();
    }),
    share: vi.fn(
      async (_group: string, _targets: string[], _role: string, _options?: object) =>
        [] as { delivered: boolean }[],
    ),
    retract: vi.fn(async () => ({ removed: [], kept: [], failed: [] })),
    setupFamily: vi.fn(async () => []),
    addMember: vi.fn(),
    removeMember: vi.fn(),
    rename: vi.fn(),
    unverified: vi.fn(async (): Promise<UnverifiedFolder[]> => []),
    verifyFolder: vi.fn(async () => {}),
    repairable: vi.fn(async () => false),
    repairAccess: vi.fn(async () => {}),
  };
  vi.mocked(groupDirectory).mockResolvedValue(directory as unknown as GroupDirectory);
  vi.mocked(readGrants).mockResolvedValue({
    url: `${root}drive/notes.md`,
    grants: [],
    version: "test" as never,
  });
  return directory;
}
it("creates a group and shows a grants warning before deletion", async () => {
  const directory = setup();
  render(
    <AccountsContext.Provider value={context}>
      <GroupsSettings />
    </AccountsContext.Provider>,
  );
  const create = await screen.findByRole("region", { name: "Create group" });
  await waitFor(() =>
    expect(
      (within(create).getByLabelText("Group name", { exact: true }) as HTMLInputElement).disabled,
    ).toBe(false),
  );
  fireEvent.change(within(create).getByLabelText("Group name", { exact: true }), {
    target: { value: "Book club" },
  });
  fireEvent.click(within(create).getByRole("button", { name: "Create group" }));
  const group = await screen.findByRole("region", { name: "Book club" });
  // One row: its name and size. Everything else waits in the menu or the opened row.
  expect(
    within(group).getByRole("button", { name: /^Book club/, expanded: false }).textContent,
  ).toBe("Book club0 members");
  expect(within(group).queryByRole("textbox", { name: "Group name" })).toBeNull();
  // The question shows at once; what the group can open follows, and only then can it go.
  const scan = deferred<{ group: string; resources: string[] }>();
  directory.grants.mockReturnValueOnce(scan.promise);
  await chooseDelete(group, "Book club");
  const question = await screen.findByRole("alertdialog", { name: 'Delete "Book club"?' });
  const confirm = within(question).getByRole("button", {
    name: "Delete group",
  }) as HTMLButtonElement;
  expect(confirm.disabled).toBe(true);
  expect(within(question).getByRole("status").textContent).toContain("Checking");
  scan.resolve({ group: `${root}groups/new.ttl#this`, resources: [`${root}drive/my%20notes.md`] });
  expect(await within(question).findByText("drive/my notes.md")).toBeTruthy();
  expect(directory.delete).not.toHaveBeenCalled();
  fireEvent.click(confirm);
  await waitFor(() => expect(directory.delete).toHaveBeenCalledTimes(1));
  expect((await screen.findByText('Deleted "Book club".')).getAttribute("role")).toBe("status");
  expect(screen.queryByRole("region", { name: "Book club" })).toBeNull();
});
it("cancels a deletion, and says why a group can't be checked", async () => {
  const directory = setup();
  renderSettings();
  const family = await screen.findByRole("region", { name: "Family" });
  directory.grants.mockResolvedValueOnce({ group: "", resources: [] });
  await chooseDelete(family, "Family");
  const question = await screen.findByRole("alertdialog");
  expect(
    await within(question).findByText("You haven't shared anything with this group."),
  ).toBeTruthy();
  fireEvent.click(within(question).getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  directory.grants.mockRejectedValueOnce(new Error("The grants scan is incomplete"));
  await chooseDelete(family, "Family");
  expect((await screen.findByRole("alert")).textContent).toBe("The grants scan is incomplete");
  expect(screen.queryByRole("alertdialog")).toBeNull();
  expect(directory.delete).not.toHaveBeenCalled();
});
it("offers to repair a groups folder that lost its public access, and says when it did", async () => {
  const directory = setup();
  directory.list.mockRejectedValueOnce(new Error(GROUP_UNSAFE));
  directory.repairable.mockResolvedValueOnce(true);
  renderSettings();
  const repair = await screen.findByRole("region", { name: "Repair group sharing" });
  expect(repair.textContent).toContain("lets anyone read the names and members of your groups");
  // It is broken, not empty, and the button replaces a message nobody could act on.
  expect(screen.queryByText("No groups yet.")).toBeNull();
  expect(screen.queryByRole("alert")).toBeNull();
  expect(directory.repairAccess).not.toHaveBeenCalled();
  fireEvent.click(within(repair).getByRole("button", { name: "Repair group access" }));
  const done = await screen.findByText("Group sharing repaired.");
  await waitFor(() => expect(document.activeElement).toBe(done));
  expect(directory.repairAccess).toHaveBeenCalledOnce();
  expect(screen.queryByRole("region", { name: "Repair group sharing" })).toBeNull();
  expect(await screen.findByRole("region", { name: "Family" })).toBeTruthy();
});
it.each([
  ["it lacks more than that", async () => false],
  [
    "that can't be found out",
    async () => {
      throw new Error("Offline");
    },
  ],
])("offers no repair for an unsafe groups folder when %s", async (_name, repairable) => {
  const directory = setup();
  directory.list.mockRejectedValueOnce(new Error(GROUP_UNSAFE));
  directory.repairable.mockImplementationOnce(repairable);
  renderSettings();
  expect((await screen.findByRole("alert")).textContent).toBe(GROUP_UNSAFE);
  expect(screen.queryByRole("button", { name: "Repair group access" })).toBeNull();
});
it("points from the share dialog to the settings when group sharing is broken", async () => {
  const directory = setup();
  directory.list.mockRejectedValueOnce(new Error(GROUP_UNSAFE));
  render(<GroupSharingHost session={session} url={`${root}drive/file.txt`} />);
  expect(await screen.findByText(/Group sharing has stopped working/)).toBeTruthy();
  expect(screen.getByRole("link", { name: "Manage groups & family" })).toBeTruthy();
});
const groupFolder = (overrides: Partial<UnverifiedFolder> = {}): UnverifiedFolder => ({
  folder: "groups",
  documents: [`${root}groups/a.ttl`, `${root}groups/b.ttl`],
  contents: [
    {
      url: `${root}groups/a.ttl`,
      inherits: true,
      etag: '"v1"',
      kind: "group",
      name: "Family",
      members: ["https://bob.example/#me", "https://carol.example/#me"],
    },
    {
      url: `${root}groups/b.ttl`,
      inherits: true,
      etag: '"v1"',
      kind: "group",
      name: "Team",
      members: [],
    },
  ],
  planted: false,
  keepable: true,
  ...overrides,
});
const settingsFolder = (overrides: Partial<UnverifiedFolder> = {}): UnverifiedFolder => ({
  folder: "settings",
  documents: [`${root}settings/group-sharing/state.json`],
  contents: [
    {
      url: `${root}settings/group-sharing/state.json`,
      inherits: true,
      etag: '"v1"',
      kind: "settings",
      family: `${root}groups/family.ttl#this`,
      spaces: [{ group: `${root}groups/family.ttl#this`, urls: [`${root}private/`] }],
    },
  ],
  planted: false,
  keepable: true,
  ...overrides,
});
function renderSettings() {
  render(
    <AccountsContext.Provider value={context}>
      <GroupsSettings />
    </AccountsContext.Provider>,
  );
}
it("shows each changed group and its members, and keeps them only after a confirmation", async () => {
  const directory = setup();
  directory.unverified.mockResolvedValueOnce([groupFolder()]);
  directory.list.mockRejectedValueOnce(new Error(GROUPS_UNVERIFIED));
  renderSettings();
  const notice = await screen.findByRole("region", { name: "Group files changed" });
  expect(
    within(notice).getByText(
      "2 group files were changed outside the suite. Review them, then keep or remove them.",
    ),
  ).toBeTruthy();
  expect(within(notice).getByText("Family")).toBeTruthy();
  const members = within(notice).getByRole("list", { name: "Members of Family" });
  expect(
    within(members)
      .getAllByRole("listitem")
      .map((item) => item.textContent),
  ).toEqual(["https://bob.example/#me", "https://carol.example/#me"]);
  expect(within(notice).getByText("No members")).toBeTruthy();
  expect(within(notice).getByText(/anyone who could change this folder before/)).toBeTruthy();
  expect(await screen.findByRole("alert")).toHaveProperty("textContent", GROUPS_UNVERIFIED);
  // Nothing else can be changed until the owner decides.
  const create = screen.getByRole("region", { name: "Create group" });
  expect((create.querySelector("fieldset") as HTMLFieldSetElement).disabled).toBe(true);
  // Remove comes first; Keep needs a confirmation, which takes focus.
  const buttons = within(notice).getAllByRole("button");
  expect(buttons.map((button) => button.textContent)).toEqual(["Remove", "Keep"]);
  const keep = within(notice).getByRole("button", { name: "Keep" });
  fireEvent.click(keep);
  const confirm = within(notice).getByRole("group", {
    name: "Keep these 2 groups and their members as they are?",
  });
  expect(document.activeElement).toBe(confirm);
  expect(within(confirm).getByText("Groups you keep: Family, Team.")).toBeTruthy();
  expect(directory.verifyFolder).not.toHaveBeenCalled();
  // Cancel returns focus to the button that opened the confirmation.
  fireEvent.click(within(confirm).getByRole("button", { name: "Cancel" }));
  expect(document.activeElement).toBe(within(notice).getByRole("button", { name: "Keep" }));
  fireEvent.click(within(notice).getByRole("button", { name: "Keep" }));
  fireEvent.click(within(notice).getByRole("button", { name: "Keep files" }));
  await waitFor(() =>
    expect(directory.verifyFolder).toHaveBeenCalledWith("groups", "keep", groupFolder().documents, {
      [`${root}groups/a.ttl`]: '"v1"',
      [`${root}groups/b.ttl`]: '"v1"',
    }),
  );
  await waitFor(() =>
    expect(screen.queryByRole("region", { name: "Group files changed" })).toBeNull(),
  );
  // Focus moves to the announced outcome.
  const status = await screen.findByText("Group files kept.");
  expect(status.getAttribute("role")).toBe("status");
  await waitFor(() => expect(document.activeElement).toBe(status));
  expect(await screen.findByRole("region", { name: "Family" })).toBeTruthy();
  expect((create.querySelector("fieldset") as HTMLFieldSetElement).disabled).toBe(false);
});
it("warns that removing groups ends their shares, and shows the settings' Family spaces", async () => {
  const directory = setup();
  directory.unverified.mockResolvedValueOnce([
    groupFolder({
      documents: [`${root}groups/a.ttl`],
      contents: groupFolder().contents.slice(0, 1),
    }),
    settingsFolder(),
  ]);
  renderSettings();
  const notice = await screen.findByRole("region", { name: "Group files changed" });
  expect(
    within(notice).getByText(
      "1 group file was changed outside the suite. Review them, then keep or remove them.",
    ),
  ).toBeTruthy();
  const settings = screen.getByRole("region", { name: "Group settings changed" });
  expect(
    within(settings).getByText(
      "Your group sharing settings were changed outside the suite. Review them, then keep or remove them.",
    ),
  ).toBeTruthy();
  // The Family group is named from the listed groups; its spaces are listed.
  expect(within(settings).getByText("Family group: Family")).toBeTruthy();
  expect(
    within(
      within(settings).getByRole("list", { name: "Spaces for your Family group, Family" }),
    ).getByText(`${root}private/`),
  ).toBeTruthy();
  expect(
    within(settings).getByText(/Kept settings can give each group listed access to the spaces/),
  ).toBeTruthy();
  fireEvent.click(within(settings).getByRole("button", { name: "Keep" }));
  expect(
    within(settings).getByText(
      `Groups that can be given access to spaces: your Family group, Family: ${root}private/.`,
    ),
  ).toBeTruthy();
  fireEvent.click(within(settings).getByRole("button", { name: "Cancel" }));
  const remove = within(notice).getByRole("button", { name: "Remove" });
  fireEvent.click(remove);
  const removal =
    "Remove these group files from your pod? Every share made through these groups ends. This can't be undone.";
  const confirm = within(notice).getByRole("group", { name: removal });
  expect(document.activeElement).toBe(confirm);
  expect(directory.verifyFolder).not.toHaveBeenCalled();
  fireEvent.click(within(confirm).getByRole("button", { name: "Cancel" }));
  expect(within(notice).queryByRole("group", { name: removal })).toBeNull();
  expect(document.activeElement).toBe(within(notice).getByRole("button", { name: "Remove" }));
  fireEvent.click(within(notice).getByRole("button", { name: "Remove" }));
  fireEvent.click(
    within(within(notice).getByRole("group", { name: removal })).getByRole("button", {
      name: "Remove files",
    }),
  );
  await waitFor(() =>
    expect(directory.verifyFolder).toHaveBeenCalledWith(
      "groups",
      "discard",
      [`${root}groups/a.ttl`],
      expect.any(Object),
    ),
  );
  expect(directory.verifyFolder).toHaveBeenCalledTimes(1);
  await waitFor(() => expect(document.activeElement?.textContent).toBe("Group files removed."));
});
it("offers only removal for planted or unkeepable files, and focuses a failure", async () => {
  const directory = setup();
  directory.unverified.mockResolvedValueOnce([
    groupFolder({
      documents: [`${root}groups/a.ttl`, `${root}groups/b.ttl`, `${root}groups/c.ttl`],
      contents: [
        { url: `${root}groups/a.ttl`, inherits: true, etag: '"v1"', kind: "unreadable" },
        {
          url: `${root}groups/b.ttl`,
          inherits: false,
          etag: '"v1"',
          kind: "group",
          name: "",
          members: [],
        },
      ],
      keepable: false,
    }),
    settingsFolder({
      contents: [
        {
          url: `${root}settings/group-sharing/state.json`,
          inherits: true,
          etag: '"v1"',
          kind: "settings",
          family: `${root}groups/unknown.ttl#this`,
          spaces: [],
        },
      ],
      planted: true,
      keepable: false,
    }),
  ]);
  directory.verifyFolder.mockRejectedValueOnce(new Error("Storage unavailable"));
  renderSettings();
  const notice = await screen.findByRole("region", { name: "Group files changed" });
  expect(within(notice).getByText("This file can't be read, so it can't be kept.")).toBeTruthy();
  expect(within(notice).getByText("Unnamed group")).toBeTruthy();
  expect(
    within(notice).getByText("This file has its own access settings, so it can't be kept."),
  ).toBeTruthy();
  expect(within(notice).getByText("1 more file isn't shown, so it can't be kept.")).toBeTruthy();
  expect(
    within(notice).getByText("Some of these files can't be kept. Remove them to continue."),
  ).toBeTruthy();
  expect(within(notice).queryByRole("button", { name: "Keep" })).toBeNull();
  const settings = screen.getByRole("region", { name: "Group settings changed" });
  expect(within(settings).getByText(`Family group: ${root}groups/unknown.ttl#this`)).toBeTruthy();
  expect(within(settings).getByText("No spaces")).toBeTruthy();
  expect(within(settings).getByText(/added by someone else while this folder/)).toBeTruthy();
  expect(within(settings).queryByRole("button", { name: "Keep" })).toBeNull();
  fireEvent.click(within(settings).getByRole("button", { name: "Remove" }));
  expect(
    within(settings).getByRole("group", {
      name: "Remove these group settings from your pod? This can't be undone.",
    }),
  ).toBeTruthy();
  fireEvent.click(within(settings).getByRole("button", { name: "Remove files" }));
  const alert = await screen.findByRole("alert");
  expect(alert.textContent).toBe("Storage unavailable");
  await waitFor(() => expect(document.activeElement).toBe(alert));
  expect(screen.queryByText("Group settings removed.")).toBeNull();
});
it("names the group each stored space is for, never calling another group's the Family's", async () => {
  const directory = setup();
  const family = `${root}groups/family.ttl#this`;
  const other = `${root}groups/other.ttl#this`;
  directory.unverified.mockResolvedValueOnce([
    settingsFolder({
      contents: [
        {
          url: `${root}settings/group-sharing/state.json`,
          inherits: true,
          etag: '"v1"',
          kind: "settings",
          family,
          spaces: [
            { group: family, urls: [`${root}photos/`] },
            { group: other, urls: [`${root}private/`, `${root}work/`] },
            { group: null, urls: [`${root}stray/`] },
          ],
        },
      ],
    }),
  ]);
  renderSettings();
  const settings = await screen.findByRole("region", { name: "Group settings changed" });
  const byGroup = (name: string) =>
    within(settings).getByRole("list", { name: `Spaces for ${name}` });
  expect(within(byGroup("your Family group, Family")).getByText(`${root}photos/`)).toBeTruthy();
  expect(
    within(byGroup(`${other}, not your Family group`)).getByText(`${root}private/`),
  ).toBeTruthy();
  expect(within(byGroup("no group (never given access)")).getByText(`${root}stray/`)).toBeTruthy();
  fireEvent.click(within(settings).getByRole("button", { name: "Keep" }));
  expect(
    within(settings).getByText(
      `Groups that can be given access to spaces: your Family group, Family: ${root}photos/; ${other}, not your Family group: ${root}private/, ${root}work/.`,
    ),
  ).toBeTruthy();
});
it("shows only the error when the decision succeeds but the refresh after it fails", async () => {
  const directory = setup();
  directory.unverified
    .mockResolvedValueOnce([settingsFolder()])
    .mockRejectedValueOnce(new Error("Storage unavailable"));
  renderSettings();
  const settings = await screen.findByRole("region", { name: "Group settings changed" });
  fireEvent.click(within(settings).getByRole("button", { name: "Remove" }));
  fireEvent.click(within(settings).getByRole("button", { name: "Remove files" }));
  const alert = await screen.findByRole("alert");
  expect(alert.textContent).toBe("Storage unavailable");
  expect(directory.verifyFolder).toHaveBeenCalledWith(
    "settings",
    "discard",
    settingsFolder().documents,
    expect.any(Object),
  );
  await waitFor(() => expect(document.activeElement).toBe(alert));
  expect(screen.queryByText("Group settings removed.")).toBeNull();
});
it("keeps settings that list no spaces, and has no Family group", async () => {
  const directory = setup();
  directory.unverified.mockResolvedValueOnce([
    settingsFolder({
      contents: [
        {
          url: `${root}settings/group-sharing/state.json`,
          inherits: true,
          etag: '"v1"',
          kind: "settings",
          family: null,
          spaces: [],
        },
      ],
    }),
  ]);
  renderSettings();
  const settings = await screen.findByRole("region", { name: "Group settings changed" });
  expect(within(settings).getByText("Family group: none")).toBeTruthy();
  fireEvent.click(within(settings).getByRole("button", { name: "Keep" }));
  expect(within(settings).getByRole("group", { name: "Keep these group settings as they are?" }));
  expect(
    within(settings).getByText("These settings give no group access to any space."),
  ).toBeTruthy();
  fireEvent.click(within(settings).getByRole("button", { name: "Keep files" }));
  await waitFor(() =>
    expect(directory.verifyFolder).toHaveBeenCalledWith(
      "settings",
      "keep",
      settingsFolder().documents,
      Object.fromEntries(settingsFolder().contents.map((c) => [c.url, '"v1"'])),
    ),
  );
  await waitFor(() => expect(document.activeElement?.textContent).toBe("Group settings kept."));
});
it("words keeping a single group", async () => {
  const directory = setup();
  directory.unverified.mockResolvedValueOnce([
    groupFolder({
      documents: [`${root}groups/a.ttl`],
      contents: groupFolder().contents.slice(0, 1),
    }),
  ]);
  renderSettings();
  const notice = await screen.findByRole("region", { name: "Group files changed" });
  fireEvent.click(within(notice).getByRole("button", { name: "Keep" }));
  expect(
    within(notice).getByRole("group", {
      name: "Keep this group and its members as they are?",
    }),
  ).toBeTruthy();
  expect(directory.verifyFolder).not.toHaveBeenCalled();
});
it("says nothing about groups in the share dialog on a pod that can't share with them", async () => {
  setup();
  vi.mocked(groupDirectory).mockRejectedValueOnce(new Error(GROUP_UNSUPPORTED));
  render(<GroupSharingHost session={session} url={`${root}drive/file.txt`} />);
  await waitFor(() => expect(screen.queryByRole("region", { name: "Group sharing" })).toBeNull());
  expect(screen.queryByText(GROUP_UNSUPPORTED)).toBeNull();
  expect(
    (screen.getByRole("button", { name: "Share with group" }) as HTMLButtonElement).disabled,
  ).toBe(true);
});

it("tells the folder owner when a pod cannot grant symbolic group access", async () => {
  const directory = setup();
  vi.mocked(groupDirectory).mockRejectedValueOnce(new Error(GROUP_UNSUPPORTED));
  const changeGroup = vi.fn();
  render(
    <GroupSharingHost session={session} url={`${root}drive/Team/`} changeGroup={changeGroup} />,
  );
  expect(await screen.findByText(GROUP_UNSUPPORTED)).toBeTruthy();
  expect(screen.getByRole("button", { name: "Share with group" })).toHaveProperty("disabled", true);
  expect(directory.share).not.toHaveBeenCalled();
  expect(changeGroup).not.toHaveBeenCalled();
});

it("allows a folder owner to check groups again after a stalled read and ignores its late result", async () => {
  const directory = setup();
  const stalled = deferred<Awaited<ReturnType<typeof directory.list>>>();
  directory.list.mockReturnValueOnce(stalled.promise);
  const changeGroup = vi.fn();
  const onRetryRead = vi.fn();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    render(
      <GroupSharingHost
        session={session}
        url={`${root}drive/Team/`}
        changeGroup={changeGroup}
        onRetryRead={onRetryRead}
      />,
    );
    await vi.advanceTimersByTimeAsync(SAVE_RELOAD_TIMEOUT_MS + 1);
  } finally {
    vi.useRealTimers();
  }
  expect(await screen.findByText(/Couldn't read groups or their access/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Check groups again" }));
  expect(onRetryRead).toHaveBeenCalledOnce();
  await waitFor(() => expect(directory.list).toHaveBeenCalledTimes(2));
  stalled.resolve([]);
  await pickFamily();
  expect(screen.queryByText(/Couldn't read groups or their access/)).toBeNull();
  expect(directory.share).not.toHaveBeenCalled();
  expect(changeGroup).not.toHaveBeenCalled();
});

it("a confirmed folder grant and failed document give one notice and an incomplete result", async () => {
  const directory = setup();
  const onSaved = vi.fn();
  const changeGroup = vi.fn<NonNullable<ComponentProps<typeof GroupSharing>["changeGroup"]>>(
    async (_change, _signal, folderSaved) => {
      folderSaved();
      throw new Error("Couldn't share the minutes.");
    },
  );
  render(
    <GroupSharingHost
      session={session}
      url={`${root}drive/Team/`}
      onSaved={onSaved}
      changeGroup={changeGroup}
    />,
  );
  await pickFamily();
  fireEvent.click(screen.getByRole("button", { name: "Share with group" }));
  expect(await screen.findByText(/Couldn't share the minutes/)).toBeTruthy();
  expect(changeGroup).toHaveBeenCalledExactlyOnceWith(
    { id: `${root}groups/family.ttl#this`, name: "Family", before: null, role: "viewer" },
    expect.any(AbortSignal),
    expect.any(Function),
  );
  expect(onSaved).toHaveBeenCalledExactlyOnceWith(true);
  expect(directory.share).not.toHaveBeenCalled();
  await waitFor(() =>
    expect(shareResults).toEqual([{ complete: false, members: ["https://bob.example/#me"] }]),
  );
});
it("lists group names and member counts in the recipient picker", async () => {
  setup();
  render(<GroupSharingHost session={session} url={`${root}drive/file.txt`} />);
  const input = screen.getByRole("combobox", { name: "Add groups" });
  await waitFor(() => expect((input as HTMLInputElement).disabled).toBe(false));
  fireEvent.focus(input);
  fireEvent.change(input, { target: { value: "Family" } });
  expect(await screen.findByRole("option", { name: /Family · 1 member/ })).toBeTruthy();
});

it("uses the dialog's complete group check once, then checks both parts after a change", async () => {
  const directory = setup();
  const url = `${root}calendar/one.ttl`;
  const targets = [url, `${root}calendar/one/`];
  render(<GroupSharingHost session={session} url={url} targets={targets} noGroupGrants />);
  await pickFamily();
  expect(directory.list).toHaveBeenCalledOnce();
  expect(readGrants).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Share with group" }));
  await waitFor(() => expect(directory.share).toHaveBeenCalledOnce());
  await waitFor(() =>
    expect(vi.mocked(readGrants).mock.calls.map(([target]) => target)).toEqual(targets),
  );
});

it("shares a multi-resource item through one library operation", async () => {
  const directory = setup();
  const targets = [`${root}tracker.ttl`, `${root}tasks/`];
  render(<GroupSharingHost session={session} url={targets[0] as string} targets={targets} />);
  const input = screen.getByRole("combobox", { name: "Add groups" });
  fireEvent.focus(input);
  fireEvent.change(input, { target: { value: "Family" } });
  fireEvent.click(await screen.findByRole("option", { name: /Family · 1 member/ }));
  fireEvent.click(screen.getByRole("button", { name: "Share with group" }));
  await waitFor(() =>
    expect(directory.share).toHaveBeenCalledExactlyOnceWith(
      `${root}groups/family.ttl#this`,
      targets,
      "viewer",
      { signal: expect.any(AbortSignal), notify: false },
    ),
  );
});

it("edits membership, renames groups and resumes Family setup", async () => {
  const directory = setup();
  render(
    <AccountsContext.Provider value={context}>
      <GroupsSettings />
    </AccountsContext.Provider>,
  );
  const family = await screen.findByRole("region", { name: "Family" });
  expect(screen.getByText(/Anyone can read the names of your groups/)).toBeTruthy();
  fireEvent.click(within(family).getByRole("button", { name: /^Family/ }));
  fireEvent.change(within(family).getByLabelText("Group name"), {
    target: { value: "Our family" },
  });
  fireEvent.click(within(family).getByRole("button", { name: "Rename" }));
  await waitFor(() =>
    expect(directory.rename).toHaveBeenCalledWith(`${root}groups/family.ttl#this`, "Our family"),
  );
  await waitFor(() =>
    expect(
      (within(family).getByRole("button", { name: "Rename" }) as HTMLButtonElement).disabled,
    ).toBe(false),
  );
  fireEvent.click(
    within(family).getByRole("button", { name: "Remove https://bob.example/#me from Family" }),
  );
  await waitFor(() =>
    expect(directory.removeMember).toHaveBeenCalledWith(
      `${root}groups/family.ttl#this`,
      "https://bob.example/#me",
    ),
  );
  const input = within(family).getByRole("combobox", { name: "Add people" });
  await waitFor(() => expect((input as HTMLInputElement).disabled).toBe(false));
  fireEvent.change(input, { target: { value: "https://carol.example/#me" } });
  fireEvent.click(within(family).getByRole("button", { name: "Add person" }));
  fireEvent.click(within(family).getByRole("button", { name: "Add to Family" }));
  await waitFor(() =>
    expect(directory.addMember).toHaveBeenCalledWith(
      `${root}groups/family.ttl#this`,
      "https://carol.example/#me",
    ),
  );
  const setupButton = within(family).getByRole("button", {
    name: "Save and invite new members",
  });
  await waitFor(() => expect((setupButton as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(setupButton);
  await waitFor(() =>
    expect(directory.setupFamily).toHaveBeenCalledWith(`${root}groups/family.ttl#this`, []),
  );
  // The account's kind reaches the spaces as the session mode (sst-74s0).
  expect(familySpaces).toHaveBeenLastCalledWith(
    expect.objectContaining({ mode: "demo", webId: session.webId }),
    expect.any(Array),
    expect.any(String),
  );
});

it("refreshes group grants after a failed sharing write and reports the partial outcome", async () => {
  const directory = setup();
  directory.share.mockRejectedValueOnce(new Error("Denied"));
  const onSaved = vi.fn();
  render(<GroupSharingHost session={session} url={`${root}drive/file.txt`} onSaved={onSaved} />);
  const input = screen.getByRole("combobox", { name: "Add groups" });
  fireEvent.focus(input);
  fireEvent.change(input, { target: { value: "Family" } });
  fireEvent.click(await screen.findByRole("option", { name: /Family · 1 member/ }));
  fireEvent.click(screen.getByRole("button", { name: "Share with group" }));
  expect(await screen.findByText(/Review Permissions before retrying/)).toBeTruthy();
  // The list, whether the share did land, and the list again.
  await waitFor(() => expect(readGrants).toHaveBeenCalledTimes(3));
  expect(onSaved).not.toHaveBeenCalled();
});

it("removes group access data-first and keeps listing a group any target still holds", async () => {
  const { retract } = setup();
  const tracker = `${root}tracker.ttl`;
  const folder = `${root}tasks/`;
  const family = `${root}groups/family.ttl#this`;
  const held = new Set([folder]);
  vi.mocked(readGrants).mockImplementation(async (url) => ({
    url,
    version: "test" as never,
    grants: held.has(url)
      ? [{ agent: { type: "group", id: family }, role: "editor", inherited: false, source: url }]
      : [],
  }));
  const order: string[] = [];
  vi.mocked(removeGrant).mockReset();
  vi.mocked(removeGrant).mockImplementation(async ([url]) => {
    order.push(url as string);
    // The data folder removal fails: the grant stays on it.
    return {
      applied: [],
      failed: url === folder ? [{ url, error: new Error("Denied") }] : [],
      notification: { requested: false, delivered: false },
    };
  });
  // Only the data folder holds the grant (an earlier partial removal); it is still listed.
  // The host hears of each removal before it is sent, and once it has settled either way.
  const onRemoval = vi.fn((group: string) => {
    order.push(`removing ${group}`);
    return () => void order.push("settled");
  });
  render(
    <GroupRemovalContext value={onRemoval}>
      <GroupSharing session={session} url={tracker} targets={[tracker, folder]} />
    </GroupRemovalContext>,
  );
  const remove = await screen.findByRole("button", { name: "Remove group access" });
  const row = within(screen.getByRole("listitem", { name: "Family" }));
  expect(row.getByText("Editor")).toBeTruthy();
  expect(row.getByText("1 member")).toBeTruthy();
  // Its address is only for those who ask for account IDs.
  expect(screen.queryByText(family)).toBeNull();
  await waitFor(() => expect((remove as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(remove);
  expect(await screen.findByText(/Review Permissions before retrying/)).toBeTruthy();
  // Data first; the failure stops before the item itself, so the item keeps listing the group.
  const failed = [`removing ${family}`, folder, "settled"];
  expect(order).toEqual(failed);
  await waitFor(() => expect(readGrants).toHaveBeenCalledWith(folder, expect.anything()));
  expect(await screen.findByRole("button", { name: "Remove group access" })).toBeTruthy();
  // Once every removal succeeds, the group disappears.
  vi.mocked(removeGrant).mockImplementation(async ([url]) => {
    order.push(url as string);
    held.delete(url as string);
    return {
      applied: [url as string],
      failed: [],
      notification: { requested: false, delivered: false },
    };
  });
  const again = await screen.findByRole("button", { name: "Remove group access" });
  await waitFor(() => expect((again as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(again);
  await waitFor(() =>
    expect(order).toEqual([...failed, `removing ${family}`, folder, tracker, "settled"]),
  );
  // The host follows removals, so it also takes back what the item contains.
  expect(retract).not.toHaveBeenCalled();
  await waitFor(() =>
    expect(screen.queryByRole("button", { name: "Remove group access" })).toBeNull(),
  );
});

it("lists files others left in the public groups folder and removes one on request (sst-kk3o)", async () => {
  const directory = setup();
  const planted = `${root}groups/photo.png`;
  vi.mocked(foreignFiles)
    .mockClear()
    .mockResolvedValueOnce([planted])
    .mockRejectedValueOnce(new Error("Listing failed"))
    .mockResolvedValue([]);
  render(
    <AccountsContext.Provider value={context}>
      <GroupsSettings />
    </AccountsContext.Provider>,
  );
  const section = await screen.findByRole("region", { name: "Other files in your groups folder" });
  expect(within(section).getByText(/anyone may be able to read them/)).toBeTruthy();
  const remove = within(section).getByRole("button", { name: `Remove ${planted}` });
  await waitFor(() => expect((remove as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(remove);
  await waitFor(() =>
    expect(removeForeignFile).toHaveBeenCalledWith(
      expect.objectContaining({ webId: session.webId }),
      directory.container,
      planted,
    ),
  );
  // The listing after that removal failed, so the last list stays until a listing succeeds.
  await waitFor(() => expect(foreignFiles).toHaveBeenCalledTimes(2));
  const again = screen.getByRole("button", { name: `Remove ${planted}` });
  await waitFor(() => expect((again as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(again);
  await waitFor(() =>
    expect(screen.queryByRole("region", { name: "Other files in your groups folder" })).toBeNull(),
  );
});

async function pickFamily() {
  const input = screen.getByRole("combobox", { name: "Add groups" });
  await waitFor(() => expect((input as HTMLInputElement).disabled).toBe(false));
  fireEvent.focus(input);
  fireEvent.change(input, { target: { value: "Family" } });
  fireEvent.click(await screen.findByRole("option", { name: /Family · 1 member/ }));
}

it("keeps the dialog's hold past unmount until the group write settles (sst-5446)", async () => {
  const directory = setup();
  let finish: () => void = () => {};
  directory.share.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = () => resolve([]);
      }),
  );
  const release = vi.fn();
  const hold = vi.fn(() => release);
  const view = render(
    <GroupSharingHost session={session} url={`${root}drive/file.txt`} hold={hold} />,
  );
  await pickFamily();
  fireEvent.click(screen.getByRole("button", { name: "Share with group" }));
  await waitFor(() => expect(directory.share).toHaveBeenCalledTimes(1));
  expect(hold).toHaveBeenCalledTimes(1);
  view.unmount();
  expect(release).not.toHaveBeenCalled();
  finish();
  await waitFor(() => expect(release).toHaveBeenCalledTimes(1));
});

it("times out a hung group write, aborts its requests and releases the hold (sst-5a2f)", async () => {
  setup();
  const family = `${root}groups/family.ttl#this`;
  const target = `${root}drive/file.txt`;
  vi.mocked(readGrants).mockResolvedValue({
    url: target,
    version: "test" as never,
    grants: [
      { agent: { type: "group", id: family }, role: "viewer", inherited: false, source: target },
    ],
  });
  let fetched: Promise<unknown> | undefined;
  vi.mocked(removeGrant).mockReset();
  vi.mocked(removeGrant).mockImplementation(async (_urls, _agent, options) => {
    fetched = options.fetch(target);
    return new Promise(() => {});
  });
  session.fetch.mockImplementation(
    (_input: unknown, init?: RequestInit) =>
      new Promise((_, reject) =>
        init?.signal?.addEventListener("abort", () => reject(init.signal?.reason)),
      ),
  );
  const release = vi.fn();
  const settled = vi.fn();
  render(
    <GroupRemovalContext value={() => settled}>
      <GroupSharing session={session} url={target} hold={() => release} />
    </GroupRemovalContext>,
  );
  const remove = await screen.findByRole("button", { name: "Remove group access" });
  await waitFor(() => expect((remove as HTMLButtonElement).disabled).toBe(false));
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    fireEvent.click(remove);
    await vi.advanceTimersByTimeAsync(SAVE_WRITE_TIMEOUT_MS - 10);
    expect(settled).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(20);
  } finally {
    vi.useRealTimers();
  }
  await expect(fetched).rejects.toBeDefined();
  expect(settled).toHaveBeenCalledTimes(1);
  expect(release).toHaveBeenCalledTimes(1);
  expect(await screen.findByText(/Saving group access is taking too long/)).toBeTruthy();
  session.fetch.mockReset();
});

/** A group share that settles only when its signal aborts, rejecting with the abort reason. */
function abortableShare(directory: ReturnType<typeof setup>) {
  const signals: AbortSignal[] = [];
  directory.share.mockImplementationOnce(
    (_group, _targets, _role, options) =>
      new Promise((_, reject) => {
        const signal = (options as { signal: AbortSignal }).signal;
        signals.push(signal);
        signal.addEventListener("abort", () => reject(signal.reason));
      }),
  );
  return signals;
}

it("aborts a group share that times out, releases the hold and refreshes the host (M3)", async () => {
  const directory = setup();
  const signals = abortableShare(directory);
  const release = vi.fn();
  const onSaved = vi.fn();
  render(
    <GroupSharingHost
      session={session}
      url={`${root}drive/file.txt`}
      hold={() => release}
      onSaved={onSaved}
    />,
  );
  await pickFamily();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    fireEvent.click(screen.getByRole("button", { name: "Share with group" }));
    await vi.advanceTimersByTimeAsync(SAVE_WRITE_TIMEOUT_MS + 10);
  } finally {
    vi.useRealTimers();
  }
  expect(signals[0]?.aborted).toBe(true);
  expect(await screen.findByText(/Saving group access is taking too long/)).toBeTruthy();
  expect(release).toHaveBeenCalledTimes(1);
  expect(onSaved).toHaveBeenCalledTimes(1);
});

it("aborts a group share when the dialog unmounts and refreshes the host once it stops (M3)", async () => {
  const directory = setup();
  const signals = abortableShare(directory);
  const release = vi.fn();
  const onSaved = vi.fn();
  const view = render(
    <GroupSharingHost
      session={session}
      url={`${root}drive/file.txt`}
      hold={() => release}
      onSaved={onSaved}
    />,
  );
  await pickFamily();
  fireEvent.click(screen.getByRole("button", { name: "Share with group" }));
  await waitFor(() => expect(signals).toHaveLength(1));
  expect(release).not.toHaveBeenCalled();
  view.unmount();
  expect(signals[0]?.aborted).toBe(true);
  await waitFor(() => expect(release).toHaveBeenCalledTimes(1));
  expect(onSaved).toHaveBeenCalledTimes(1);
});

it("lets a group removal in flight finish after the dialog unmounts (M4)", async () => {
  setup();
  const family = `${root}groups/family.ttl#this`;
  const target = `${root}drive/file.txt`;
  vi.mocked(readGrants).mockResolvedValue({
    url: target,
    version: "test" as never,
    grants: [
      { agent: { type: "group", id: family }, role: "viewer", inherited: false, source: target },
    ],
  });
  let finish: () => void = () => {};
  let signal: AbortSignal | undefined;
  vi.mocked(removeGrant).mockReset();
  vi.mocked(removeGrant).mockImplementationOnce(async (_urls, _agent, options) => {
    await options.fetch(target);
    await new Promise<void>((resolve) => {
      finish = resolve;
    });
    await options.fetch(`${target}.acl`, { method: "PUT" });
    return { failed: [] } as never;
  });
  session.fetch.mockImplementation(async (_input: unknown, init?: RequestInit) => {
    signal = init?.signal ?? undefined;
    return new Response(null);
  });
  const release = vi.fn();
  const onSaved = vi.fn();
  const view = render(
    <GroupSharingHost session={session} url={target} hold={() => release} onSaved={onSaved} />,
  );
  const remove = await screen.findByRole("button", { name: "Remove group access" });
  await waitFor(() => expect((remove as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(remove);
  await waitFor(() => expect(session.fetch).toHaveBeenCalledWith(target, expect.anything()));
  view.unmount();
  finish();
  await waitFor(() => expect(release).toHaveBeenCalledTimes(1));
  expect(session.fetch).toHaveBeenCalledWith(
    `${target}.acl`,
    expect.objectContaining({ method: "PUT" }),
  );
  expect(signal?.aborted).toBe(false);
  expect(onSaved).toHaveBeenCalledTimes(1);
  session.fetch.mockReset();
});

it("shares as Editor, and leaves telling the members to the dialog", async () => {
  const directory = setup();
  render(<GroupSharingHost session={session} url={`${root}drive/file.txt`} />);
  await pickFamily();
  fireEvent.change(screen.getByLabelText("Group role"), { target: { value: "editor" } });
  fireEvent.click(screen.getByRole("button", { name: "Share with group" }));
  await waitFor(() =>
    expect(directory.share).toHaveBeenCalledWith(
      `${root}groups/family.ttl#this`,
      [`${root}drive/file.txt`],
      "editor",
      { signal: expect.any(AbortSignal), notify: false },
    ),
  );
  // The members of what was shared, and that all of it was: what the dialog tells them by.
  await waitFor(() =>
    expect(shareResults).toEqual([{ complete: true, members: ["https://bob.example/#me"] }]),
  );
});

it("names the members of a group whose access was saved although the answer was lost", async () => {
  const directory = setup();
  const target = `${root}drive/file.txt`;
  const book = `${root}groups/book.ttl#this`;
  const club = { id: book, name: "Book club", members: ["https://kit.example/#me"], family: false };
  const [family] = await directory.list();
  directory.list.mockResolvedValue([family, club] as never);
  const held = new Set<string>();
  vi.mocked(readGrants).mockImplementation(async (url) => ({
    url,
    version: "test" as never,
    grants: [...held].map((id) => ({
      agent: { type: "group" as const, id },
      role: "viewer" as const,
      inherited: false,
      source: url,
    })),
  }));
  // The first group's access is saved and its answer lost, so the second is never tried.
  directory.share.mockImplementationOnce(async (id) => {
    held.add(id);
    throw new Error("Connection lost");
  });
  render(<GroupSharingHost session={session} url={target} />);
  await pickFamily();
  const input = screen.getByRole("combobox", { name: "Add groups" });
  fireEvent.change(input, { target: { value: "Book" } });
  fireEvent.click(await screen.findByRole("option", { name: /Book club/ }));
  fireEvent.click(screen.getByRole("button", { name: "Share with group" }));
  await waitFor(() =>
    expect(shareResults).toEqual([{ complete: false, members: ["https://bob.example/#me"] }]),
  );
  expect(directory.share).toHaveBeenCalledTimes(1);
});

it("counts a share as saved when every group turns out to have access", async () => {
  const directory = setup();
  const release = vi.fn();
  const onSaved = vi.fn();
  let held = false;
  let answer = () => {};
  vi.mocked(readGrants).mockImplementation(async (url) => {
    // The check that follows the lost answer: nothing else may be saved until it is in.
    if (held) await new Promise<void>((resolve) => (answer = resolve));
    return {
      url,
      version: "test" as never,
      grants: held
        ? [
            {
              agent: { type: "group" as const, id: `${root}groups/family.ttl#this` },
              role: "viewer" as const,
              inherited: false,
              source: url,
            },
          ]
        : [],
    };
  });
  directory.share.mockImplementationOnce(async () => {
    held = true;
    throw new Error("Connection lost");
  });
  render(
    <GroupSharingHost
      session={session}
      url={`${root}drive/file.txt`}
      hold={() => release}
      onSaved={onSaved}
    />,
  );
  await pickFamily();
  const reads = vi.mocked(readGrants).mock.calls.length;
  fireEvent.click(screen.getByRole("button", { name: "Share with group" }));
  await waitFor(() => expect(vi.mocked(readGrants).mock.calls.length).toBe(reads + 1));
  expect(release).not.toHaveBeenCalled();
  answer();
  await waitFor(() =>
    expect(shareResults).toEqual([{ complete: true, members: ["https://bob.example/#me"] }]),
  );
  expect(release).toHaveBeenCalledTimes(1);
  expect(onSaved).toHaveBeenCalledTimes(1);
  expect(screen.queryByText(/couldn't be fully saved/)).toBeNull();
});

it("offers a group again while it has access to only part of the item", async () => {
  setup();
  const family = `${root}groups/family.ttl#this`;
  const other = "https://other.example/groups/a.ttl#this";
  const targets = [`${root}tracker.ttl`, `${root}tasks/`];
  const held = new Set([targets[0]]);
  vi.mocked(readGrants).mockImplementation(async (url) => ({
    url,
    version: "test" as never,
    grants: (held.has(url) ? [family, other] : []).map((id) => ({
      agent: { type: "group" as const, id },
      role: "viewer" as const,
      inherited: false,
      source: url,
    })),
  }));
  const onChoices = vi.fn();
  const view = render(
    <GroupSharing
      session={session}
      url={targets[0] as string}
      targets={targets}
      onChoices={onChoices}
    />,
  );
  const named = { webId: family, displayName: "Family · 1 member" };
  await waitFor(() => expect(onChoices).toHaveBeenLastCalledWith([named], [{ webId: other }]));
  view.unmount();
  held.add(targets[1]);
  render(
    <GroupSharing
      session={session}
      url={targets[0] as string}
      targets={targets}
      onChoices={onChoices}
    />,
  );
  await waitFor(() => expect(onChoices).toHaveBeenLastCalledWith([], [named, { webId: other }]));
});

// AUTHORED-BY Claude Opus 5.6
it("lists the groups that work and names the ones that don't (sst-bbsh C-24)", async () => {
  const directory = setup();
  directory.unreadable = [
    { id: `${root}groups/book%20club.ttl#this`, reason: "content" },
    { id: `${root}groups/%E0.ttl#this`, reason: "content" },
    { id: `${root}groups/2.ttl#this`, name: "Choir", reason: "access" },
  ];
  renderSettings();
  await screen.findByRole("region", { name: "Family" });
  const notice = screen.getByText("book club.ttl couldn't be read.").parentElement as HTMLElement;
  expect(notice.getAttribute("role")).toBe("status");
  expect(notice.textContent).toContain("%E0.ttl couldn't be read.");
  expect(notice.textContent).toContain('"Choir" can\'t be used');
  expect(notice.textContent).toContain("Your other groups work as usual.");
  expect(screen.queryByRole("alert")).toBeNull();
  // It is no group, so it can't be edited, shared with or made the family.
  expect(screen.queryByRole("region", { name: "Choir" })).toBeNull();
});
it("still shares with a working group while another can't be read (sst-bbsh C-24)", async () => {
  const directory = setup();
  directory.unreadable = [{ id: `${root}groups/2.ttl#this`, name: "Choir", reason: "content" }];
  const onChoices = vi.fn();
  render(
    <AccountsContext.Provider value={context}>
      <GroupSharing session={session} url={`${root}drive/notes.md`} onChoices={onChoices} />
    </AccountsContext.Provider>,
  );
  expect(await screen.findByText('"Choir" couldn\'t be read.')).toBeTruthy();
  await waitFor(() =>
    expect(onChoices).toHaveBeenLastCalledWith(
      [expect.objectContaining({ webId: `${root}groups/family.ttl#this` })],
      [],
    ),
  );
});
