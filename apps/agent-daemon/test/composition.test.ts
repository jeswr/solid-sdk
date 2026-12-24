// AUTHORED-BY Codex GPT-6.1-Sol
import { expect, it, vi } from "vitest";
import { composeDaemon } from "../src/daemon.js";
import { createMemoryState, createTestMemory } from "../src/testing.js";
import type { DaemonOptions } from "../src/types.js";
import { testRecordPort } from "./record-port.js";

const mocks = vi.hoisted(() => ({
  authenticate: vi.fn(),
  storage: vi.fn(),
  notifications: vi.fn(),
}));
vi.mock("@jeswr/pod-auth/node", () => ({ forClientCredentials: mocks.authenticate }));
vi.mock("@jeswr/storage-client", async (original) => ({
  ...(await original<typeof import("@jeswr/storage-client")>()),
  createPodClient: mocks.storage,
}));
vi.mock("@jeswr/pod-notifications", () => ({ createNotifications: mocks.notifications }));

it("uses only pod-auth client-credentials DPoP fetch for storage and notifications, and logs out on prepare failure", async () => {
  const io = vi.fn(async () => new Response(null, { status: 404 }));
  const logout = vi.fn(async () => undefined);
  const auth = { fetch: io, logout };
  mocks.authenticate.mockResolvedValue(auth);
  mocks.storage.mockResolvedValue({ storage: { protocol: "solid", root: "https://pod.example/" } });
  mocks.notifications.mockReturnValue({});
  const credentials = {
    issuer: "https://issuer.example/",
    clientId: "fixture",
    clientSecret: "synthetic-fixture",
    boundary: ["https://pod.example/"],
  };
  const options = {
    credentials,
    storageRoot: "https://pod.example/",
    ownerWebId: "https://pod.example/profile#me",
    privateTypeIndex: "https://pod.example/privateTypeIndex.ttl",
    prepare: async () => {
      throw new Error("secret /private/path");
    },
  };
  await expect(composeDaemon(options)).rejects.toThrow("Daemon composition failed");
  expect(mocks.authenticate).toHaveBeenCalledWith(credentials);
  expect(mocks.storage).toHaveBeenCalledWith({ fetch: io, storage: options.storageRoot });
  expect(logout).toHaveBeenCalledOnce();
  const state = createMemoryState();
  const prepare = async (workspace: { storage?: unknown }) => {
    expect(workspace.storage).toBe((await mocks.storage.mock.results.at(-1)?.value)?.storage);
    return {
      accounts: [],
      gate: {
        ...testRecordPort("https://pod.example/agent#me", options.ownerWebId),
        check: vi.fn(),
        release: vi.fn(),
      },
      ...state,
      agentWebId: "https://pod.example/agent#me",
      executor: {
        accountAccess: vi.fn(async (_account: { id: string }, _binding: string) => ({
          read: true,
          triage: true,
          draft: true,
          send: true,
        })),
        appliedControls: vi.fn(async (): Promise<string[]> => []),
        status: vi.fn(async () => "running" as const),
        drain: vi.fn(),
        runOutboxOnce: vi.fn(),
        onApprovalChange: vi.fn(),
        onControlOrMandateChange: vi.fn(),
        checkEntry: vi.fn(),
        transmit: vi.fn(),
      },
      gateway: { reader: { extract: vi.fn() }, proposer: { propose: vi.fn() } },
      memory: createTestMemory(),
      proposerContext: {
        instructions: "fixture",
        pod: {
          root: options.storageRoot,
          webId: options.ownerWebId,
          read: vi.fn(),
          list: vi.fn(),
          write: vi.fn(),
          delete: vi.fn(),
        },
      },
      isFlagged: async () => false,
      project: vi.fn(),
      enqueue: vi.fn(),
      audit: { append: vi.fn(), entries: () => [], sync: vi.fn() },
    } satisfies Omit<DaemonOptions, "workspace" | "notifications" | "ownerWebId">;
  };
  const composition = await composeDaemon({ ...options, prepare });
  // Scheduled connector sync is opt-in: no job unless the config enables it.
  expect(composition.connectors).toBeUndefined();
  const injected = { tick: vi.fn(), run: vi.fn(), list: vi.fn() };
  const ignored = await composeDaemon({
    ...options,
    connectors: { enabled: false },
    prepare: async (workspace) => ({ ...(await prepare(workspace)), connectors: injected }),
  });
  expect(ignored.connectors).toBeUndefined();
  const enabled = await composeDaemon({ ...options, connectors: { enabled: true }, prepare });
  expect(enabled.connectors).toEqual(
    expect.objectContaining({ tick: expect.any(Function), run: expect.any(Function) }),
  );
  expect(io).not.toHaveBeenCalledWith(expect.stringContaining("integrations/"), expect.anything());
  const explicit = await composeDaemon({
    ...options,
    connectors: { enabled: true },
    prepare: async (workspace) => ({ ...(await prepare(workspace)), connectors: injected }),
  });
  expect(explicit.connectors).toBe(injected);
  expect(mocks.notifications).toHaveBeenCalledWith({
    fetch: io,
    storage: { protocol: "solid", root: options.storageRoot },
  });
  await composition.close();
  expect(logout).toHaveBeenCalledTimes(2);
});

// AUTHORED-BY Claude Opus 5.5
it("refuses a storage root outside the credential boundary before logging in (sst-b8c.20.11)", async () => {
  mocks.authenticate.mockClear();
  const prepare = vi.fn();
  const base = {
    credentials: {
      issuer: "https://issuer.example/",
      clientId: "fixture",
      clientSecret: "synthetic-fixture",
      boundary: ["https://pod.example/alice/"],
    },
    ownerWebId: "https://pod.example/alice/profile#me",
    privateTypeIndex: "https://pod.example/alice/privateTypeIndex.ttl",
    prepare,
  };
  for (const storageRoot of [
    "https://other.example/alice/",
    "https://pod.example/",
    "https://pod.example/alice-other/",
    "http://pod.example/alice/",
    "https://pod.example/alice/%2e%2e/bob/",
    "not a url",
  ])
    await expect(composeDaemon({ ...base, storageRoot })).rejects.toThrow(
      "storageRoot must lie inside credentials.boundary",
    );
  await expect(
    composeDaemon({
      ...base,
      credentials: { ...base.credentials, boundary: [] },
      storageRoot: "https://pod.example/alice/",
    }),
  ).rejects.toThrow("storageRoot must lie inside credentials.boundary");
  expect(mocks.authenticate).not.toHaveBeenCalled();
  expect(prepare).not.toHaveBeenCalled();

  // A root discovered outside the boundary is refused after login, and the session is closed.
  const logout = vi.fn(async () => undefined);
  mocks.authenticate.mockResolvedValue({ fetch: vi.fn(), logout });
  mocks.storage.mockResolvedValue({
    storage: { protocol: "solid", root: "https://other.example/alice/" },
  });
  await expect(
    composeDaemon({ ...base, storageRoot: "https://pod.example/alice/data/" }),
  ).rejects.toThrow("Daemon composition failed");
  expect(logout).toHaveBeenCalledOnce();
  expect(prepare).not.toHaveBeenCalled();
});
