// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
import { beforeEach, expect, it, vi } from "vitest";
import { ResourceWriteError } from "../src/apps/docs/lib/model/errors";
import { DriveAccessDestinationError, DriveAccessError } from "../src/apps/drive/lib/client/access";
import { BootstrapIdentityError } from "../src/apps/drive/lib/client/bootstrap";
import { DriveError } from "../src/apps/drive/lib/client/client";
import { DRIVE_ROOT_CLASS } from "../src/apps/drive/lib/constants";
import { DriveProvider, useDrive } from "../src/apps/drive/state/drive-context";
import type { PodSession } from "../src/lib/session/pod-session";
import { act, h, mount } from "./drive-ui-dom";

const discovery = vi.hoisted(() => vi.fn());
const ensure = vi.hoisted(() => vi.fn());
const createFolder = vi.hoisted(() => vi.fn());
const recheckDeletions = vi.hoisted(() => vi.fn());
const list = vi.hoisted(() => vi.fn());
const toastError = vi.hoisted(() => vi.fn());
const toastWarning = vi.hoisted(() => vi.fn());
vi.mock("@jeswr/suite-ui", async (original) => ({
  ...(await original<object>()),
  toast: Object.assign(vi.fn(), { error: toastError, warning: toastWarning }),
}));
vi.mock("../src/apps/docs/lib/model/type-index", () => ({
  discoverProfileRegistrations: discovery,
  ensureTypeRegistrations: ensure,
}));
vi.mock("../src/apps/drive/lib/client/client", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  createSolidDriveClient: () => ({ recheckDeletions, createFolder, list }),
}));

const session: PodSession = {
  mode: "solid",
  storageUrl: "https://pod.example/",
  webId: "https://pod.example/profile#me",
  displayName: "Alice",
  fetch: vi.fn(),
  publicFetch: vi.fn(),
  subscribe: () => () => {},
};
beforeEach(() => vi.resetAllMocks());

it("discovers a share destination without provisioning or registering anything", async () => {
  discovery.mockResolvedValue([]);
  let drive!: ReturnType<typeof useDrive>;
  function Probe() {
    drive = useDrive();
    return null;
  }
  await mount(h(DriveProvider, { session, provision: false, children: h(Probe) }));
  expect(drive.driveRoot).toBe("https://pod.example/drive/");
  expect(createFolder).not.toHaveBeenCalled();
  expect(ensure).not.toHaveBeenCalled();
  expect(recheckDeletions).not.toHaveBeenCalled();
  expect(session.fetch).not.toHaveBeenCalled();
});

it("retries failed discovery in the current session and clears its error", async () => {
  discovery.mockRejectedValueOnce(new Error("Storage unavailable"));
  discovery.mockResolvedValueOnce([
    { forClass: DRIVE_ROOT_CLASS, container: "https://pod.example/existing/" },
  ]);
  let drive!: ReturnType<typeof useDrive>;
  function Probe() {
    drive = useDrive();
    return null;
  }
  await mount(h(DriveProvider, { session, children: h(Probe) }));
  expect(drive.rootError).toBeInstanceOf(Error);
  expect(drive.driveRoot).toBeUndefined();
  await act(() => drive.retryRoot());
  expect(drive.driveRoot).toBe("https://pod.example/existing/");
  expect(drive.rootError).toBeUndefined();
  expect(discovery).toHaveBeenCalledTimes(2);
  expect(drive.session).toBe(session);
});

it.each([
  new DriveError("conflict", 412, "https://pod.example/settings/privateTypeIndex.ttl"),
  new ResourceWriteError("https://pod.example/settings/prefs.ttl", 412),
  new BootstrapIdentityError("https://pod.example/profile"),
])("rediscovers a competing tab's Drive registration after bootstrap fails with %s", async (error) => {
  discovery
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce([
      { forClass: DRIVE_ROOT_CLASS, container: "https://pod.example/registered/" },
    ]);
  ensure.mockRejectedValueOnce(error);
  let drive!: ReturnType<typeof useDrive>;
  function Probe() {
    drive = useDrive();
    return null;
  }
  await mount(h(DriveProvider, { session, children: h(Probe) }));
  expect(drive.driveRoot).toBe("https://pod.example/registered/");
  expect(drive.rootError).toBeUndefined();
  expect(discovery).toHaveBeenCalledTimes(2);
  expect(ensure).toHaveBeenCalledOnce();
});

it("registers again after a competing set-up without making its folder again", async () => {
  discovery.mockResolvedValue([]);
  ensure.mockRejectedValueOnce(new DriveError("conflict", 412, "https://pod.example/profile"));
  let drive!: ReturnType<typeof useDrive>;
  function Probe() {
    drive = useDrive();
    return null;
  }
  await mount(h(DriveProvider, { session, children: h(Probe) }));
  expect(drive.driveRoot).toBe("https://pod.example/drive/");
  expect(ensure).toHaveBeenCalledTimes(2);
  expect(createFolder).toHaveBeenCalledOnce();
});

it("checks the folder again when another tab was the one creating it", async () => {
  discovery.mockResolvedValue([]);
  createFolder.mockRejectedValueOnce(new DriveError("conflict", 412, "https://pod.example/drive/"));
  ensure.mockRejectedValueOnce(new DriveError("conflict", 412, "https://pod.example/profile"));
  await mount(h(DriveProvider, { session, children: null }));
  expect(ensure).toHaveBeenCalledTimes(2);
  expect(createFolder).toHaveBeenCalledTimes(2);
  // The other tab may still withdraw it, so it is not opened before the retry has settled it.
  expect(list).not.toHaveBeenCalled();
});

it("opens a new Drive folder without waiting for it to be registered", async () => {
  discovery.mockResolvedValue([]);
  let registered = () => {};
  ensure.mockReturnValue(new Promise<void>((resolve) => (registered = resolve)));
  let drive!: ReturnType<typeof useDrive>;
  function Probe() {
    drive = useDrive();
    return null;
  }
  await mount(h(DriveProvider, { session, children: h(Probe) }));
  expect(ensure).toHaveBeenCalledOnce();
  expect(drive.driveRoot).toBe("https://pod.example/drive/");
  await act(async () => registered());
  expect(toastWarning).not.toHaveBeenCalled();
});

it.each([
  [true, "https://pod.example/drive/"],
  [false, undefined],
])("on a later visit without a registration, opens the folder if it can be read: %s", async (readable, shown) => {
  discovery.mockResolvedValue([]);
  createFolder.mockRejectedValue(new DriveError("conflict", 412, "https://pod.example/drive/"));
  const error = new ResourceWriteError("https://pod.example/profile", 403);
  ensure.mockRejectedValue(error);
  if (readable) list.mockResolvedValue([]);
  else list.mockRejectedValue(new Error("refused"));
  let drive!: ReturnType<typeof useDrive>;
  function Probe() {
    drive = useDrive();
    return null;
  }
  await mount(h(DriveProvider, { session, children: h(Probe) }));
  expect(drive.driveRoot).toBe(shown);
  expect(drive.rootError).toBe(readable ? undefined : error);
  expect(toastWarning).toHaveBeenCalledTimes(readable ? 1 : 0);
});

it.each([
  ["stays open when the pod could not be read through", new DriveAccessError("503"), true],
  [
    "closes when the pod's access rules would be replaced",
    new DriveAccessDestinationError(),
    false,
  ],
])("a new Drive %s", async (_, error, open) => {
  discovery.mockResolvedValue([]);
  ensure.mockRejectedValue(error);
  let drive!: ReturnType<typeof useDrive>;
  function Probe() {
    drive = useDrive();
    return null;
  }
  await mount(h(DriveProvider, { session, children: h(Probe) }));
  expect(drive.driveRoot).toBe(open ? "https://pod.example/drive/" : undefined);
  expect(drive.rootError).toBe(open ? undefined : error);
  expect(toastWarning).toHaveBeenCalledTimes(open ? 1 : 0);
});

it("does not open a folder it could not make", async () => {
  discovery.mockResolvedValue([]);
  const refused = new DriveError("forbidden", 403, "https://pod.example/drive/");
  createFolder.mockRejectedValue(refused);
  let drive!: ReturnType<typeof useDrive>;
  function Probe() {
    drive = useDrive();
    return null;
  }
  await mount(h(DriveProvider, { session, children: h(Probe) }));
  expect(drive.driveRoot).toBeUndefined();
  expect(drive.rootError).toBe(refused);
  expect(ensure).not.toHaveBeenCalled();
});

it("bounds bootstrap restarts and uses fresh conditional-write captures each time", async () => {
  discovery.mockResolvedValue([]);
  const error = new BootstrapIdentityError("https://pod.example/settings/privateTypeIndex.ttl");
  ensure.mockRejectedValue(error);
  let drive!: ReturnType<typeof useDrive>;
  function Probe() {
    drive = useDrive();
    return null;
  }
  await mount(h(DriveProvider, { session, children: h(Probe) }));
  // The folder was made before registering failed, so Drive stays usable and says what is missing.
  expect(drive.driveRoot).toBe("https://pod.example/drive/");
  expect(drive.rootError).toBeUndefined();
  expect(toastWarning).toHaveBeenCalledOnce();
  expect(ensure).toHaveBeenCalledTimes(4);
  expect(new Set(ensure.mock.calls.map(([options]) => options.fetchImpl)).size).toBe(4);
});

it.each([
  401, 403,
])("surfaces bootstrap HTTP %s without retrying or treating it as absence", async (status) => {
  discovery.mockResolvedValue([]);
  const error = new ResourceWriteError("https://pod.example/settings/privateTypeIndex.ttl", status);
  ensure.mockRejectedValue(error);
  let drive!: ReturnType<typeof useDrive>;
  function Probe() {
    drive = useDrive();
    return null;
  }
  await mount(h(DriveProvider, { session, children: h(Probe) }));
  expect(drive.driveRoot).toBe("https://pod.example/drive/");
  expect(drive.rootError).toBeUndefined();
  expect(toastWarning).toHaveBeenCalledOnce();
  expect(ensure).toHaveBeenCalledOnce();
  expect(discovery).toHaveBeenCalledOnce();
});

it("refreshes listings on Retry even when the deletion was already settled elsewhere", async () => {
  discovery.mockResolvedValue([]);
  recheckDeletions.mockResolvedValueOnce(["https://pod.example/drive/a.txt"]);
  recheckDeletions.mockResolvedValueOnce([]);
  let drive!: ReturnType<typeof useDrive>;
  function Probe() {
    drive = useDrive();
    return null;
  }
  await mount(h(DriveProvider, { session, children: h(Probe) }));
  const refresh = vi.fn();
  drive.changes.subscribe("https://pod.example/drive/", refresh);
  const [message, options] = toastError.mock.calls[0] ?? [];
  expect(message).toBe("Still deleting on the server");
  await act(async () => options.action.onClick());
  expect(recheckDeletions).toHaveBeenCalledTimes(2);
  expect(refresh).toHaveBeenCalled();
});
