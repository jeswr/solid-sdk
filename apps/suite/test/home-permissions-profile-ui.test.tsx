// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
// What Permissions, the share dialog and Settings say and ask about the account's own profile.
import { Toaster } from "@jeswr/suite-ui";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "../../../packages/suite-ui/node_modules/@testing-library/react";
import { PermissionAccessRow } from "../src/apps/home/components/permissions/permission-access";
import { ProfileRepair } from "../src/apps/home/components/permissions/profile-repair";
import {
  type AgentRow,
  CLOSE_PROFILE,
  type ModeId,
  makeProfileReadable,
  type PermissionLine,
  PROFILE_STAYS_PUBLIC,
} from "../src/apps/home/lib/permissions";
import type { PermissionsBinding } from "../src/apps/home/state/permissions";
import { ShareDialog } from "../src/shell/share";
import type { SharingAdapter } from "../src/shell/share/types";
import { wacShareCapabilities } from "../src/shell/share/wac-adapter";

vi.mock("../src/apps/home/lib/permissions/public-profile", async (original) => ({
  ...(await original<object>()),
  makeProfileReadable: vi.fn(async () => {}),
}));
const ROOT = "https://pod.test/";
const CARD = `${ROOT}profile/card`;
const ME = `${CARD}#me`;
const line = (url: string, modes: ModeId[] = ["read"], more = {}): PermissionLine => ({
  key: url + modes,
  dataType: { id: url, label: url === CARD ? "Contacts" : "Files" },
  domainId: "other",
  role: "viewer",
  modes,
  inherited: false,
  resources: [
    {
      url,
      isContainer: url.endsWith("/"),
      modes,
      inherited: false,
      source: `${url}.acl`,
      node: `${url}.acl#public`,
      subject: { kind: "public" },
      system: "wac",
      ...more,
    },
  ],
});
function show(...lines: PermissionLine[]) {
  const row: AgentRow = { key: "public", id: "public", kind: "public", lines };
  const revoke = vi.fn(async () => {});
  const binding = {
    status: "ready",
    rows: [row],
    failures: [],
    truncated: false,
    removed: {},
    busy: false,
    online: true,
    clients: {},
    revoke,
    undo: vi.fn(),
    collapse: vi.fn(),
  } as unknown as PermissionsBinding;
  render(
    <PermissionAccessRow
      row={row}
      binding={binding}
      storage={ROOT}
      webId={ME}
      view="overview"
      technical={false}
      alwaysExpanded
    />,
  );
  return revoke;
}
const makePrivate = () => screen.getByRole<HTMLButtonElement>("button", { name: "Make private" });
HTMLElement.prototype.scrollIntoView ??= () => {};
beforeEach(() =>
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  })),
);
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("says that the profile stays, and has nothing to make private when only it is public", () => {
  show(line(CARD), line(`${ROOT}drive/a.txt`));
  expect(
    screen.getAllByText(PROFILE_STAYS_PUBLIC).some((e) => e.matches(".hm-permission-groups")),
  ).toBe(true);
  fireEvent.click(makePrivate());
  expect(screen.getByRole("alertdialog").textContent).toContain(PROFILE_STAYS_PUBLIC);
  cleanup();
  show(line(CARD));
  expect(makePrivate().disabled).toBe(true);
  cleanup();
  show(line(CARD, ["read", "write"]));
  expect(makePrivate().disabled).toBe(false);
});

it.each([
  "all",
  "listing",
])("asks before listing the storage address in the profile (%s)", (what) => {
  const revoke = show(line(CARD), line(ROOT));
  if (what === "all") fireEvent.click(makePrivate());
  else fireEvent.click(screen.getAllByRole("switch")[1] as HTMLElement);
  const dialog = screen.getByRole("alertdialog");
  expect(dialog.textContent).toContain("Your profile will show your storage address");
  if (what === "listing") {
    expect(dialog.textContent).toContain("Hide the list in your top folder?");
    expect(dialog.textContent).not.toContain("your whole pod");
    expect(dialog.textContent).toContain("This won't change who can open the files inside");
  }
  fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
  expect(revoke).not.toHaveBeenCalled();
  if (what === "all") fireEvent.click(makePrivate());
  else fireEvent.click(screen.getAllByRole("switch")[1] as HTMLElement);
  fireEvent.click(
    within(screen.getByRole("alertdialog")).getByRole("button", { name: "Remove access" }),
  );
  expect(revoke).toHaveBeenCalledWith(what === "all" ? "makePrivate" : line(ROOT), true);
});

it("warns before the profile's own switch closes it, with the safe answer first", async () => {
  const revoke = show(line(CARD), line(`${ROOT}drive/a.txt`));
  const [own, other] = screen.getAllByRole("switch", { name: /for Anyone with the link/ });
  fireEvent.click(own as HTMLElement);
  const dialog = screen.getByRole("alertdialog", { name: CLOSE_PROFILE.title });
  expect(dialog.textContent).toContain("you may not be able to sign in to any app");
  await waitFor(() => expect(document.activeElement?.textContent).toBe(CLOSE_PROFILE.keep));
  fireEvent.click(within(dialog).getByRole("button", { name: CLOSE_PROFILE.keep }));
  expect(revoke).not.toHaveBeenCalled();
  fireEvent.click(own as HTMLElement);
  fireEvent.click(screen.getByRole("button", { name: CLOSE_PROFILE.close }));
  expect(revoke).toHaveBeenCalledOnce();
  fireEvent.click(other as HTMLElement);
  expect(revoke).toHaveBeenCalledTimes(2);
});

it("says that the profile stays when its folder's public access ends", () => {
  show(line(`${ROOT}profile/`, ["read"], { scope: "members", inherited: true }));
  fireEvent.click(screen.getByRole("switch", { name: /for Anyone with the link/ }));
  expect(screen.getByRole("alertdialog").textContent).toContain(PROFILE_STAYS_PUBLIC);
});

it("asks in the share dialog too, before it restricts the profile", async () => {
  const setGeneral = vi.fn(async () => {});
  const adapter = {
    load: async () => ({
      people: [{ webId: ME, role: "owner" }],
      general: { mode: "link", role: "viewer" },
      canManage: true,
    }),
    setGeneral,
  } as unknown as SharingAdapter;
  render(
    <ShareDialog
      open
      onOpenChange={vi.fn()}
      caps={wacShareCapabilities}
      url={CARD}
      name="card"
      kind="file"
      suiteHref="https://suite.example/drive"
      adapter={adapter}
      restrictWarning={CLOSE_PROFILE}
    />,
  );
  const restrict = async () => {
    const general = await screen.findByRole("combobox", { name: "General access" });
    general.focus();
    fireEvent.keyDown(general, { key: "Enter" });
    fireEvent.click(await screen.findByRole("option", { name: /Restricted/ }));
    return screen.findByRole("alertdialog", { name: CLOSE_PROFILE.title });
  };
  fireEvent.click(within(await restrict()).getByRole("button", { name: CLOSE_PROFILE.keep }));
  expect(setGeneral).not.toHaveBeenCalled();
  fireEvent.click(within(await restrict()).getByRole("button", { name: CLOSE_PROFILE.close }));
  await waitFor(() =>
    expect(setGeneral).toHaveBeenCalledWith(CARD, { mode: "restricted" }, expect.anything()),
  );
});

const session = { fetch: vi.fn(), webId: ME, storageUrl: ROOT, mode: "solid" as const };
const strangers = (...answers: number[]) =>
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => {
      const status = answers.length > 1 ? answers.shift() : answers[0];
      if (!status) throw new TypeError("Failed to fetch");
      return new Response(null, { status });
    }),
  );
const offer = () => screen.queryByRole("button", { name: "Make your profile readable again" });

it("offers to open a closed profile, and says how that went", async () => {
  strangers(401, 401, 200);
  render(
    <>
      <ProfileRepair session={session} />
      <Toaster />
    </>,
  );
  await waitFor(() => expect(offer()).toBeTruthy());
  fireEvent.click(offer() as HTMLElement);
  await screen.findByText(/couldn't be made readable again/);
  await waitFor(() => expect(offer()?.hasAttribute("disabled")).toBe(false));
  fireEvent.click(offer() as HTMLElement);
  await waitFor(() => expect(offer()).toBeNull());
  expect(makeProfileReadable).toHaveBeenCalledTimes(2);
  await screen.findByText("Everyone can read your profile again");
});

it.each([200, 404, 0])("offers nothing after %s", async (answer) => {
  strangers(answer);
  render(<ProfileRepair session={session} />);
  await waitFor(() => expect(globalThis.fetch).toHaveBeenCalled());
  await new Promise((resolve) => setTimeout(resolve));
  expect(offer()).toBeNull();
});
