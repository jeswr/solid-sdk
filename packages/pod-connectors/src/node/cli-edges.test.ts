// AUTHORED-BY Claude Fable 5.2
import { env } from "node:process";
import { afterEach, describe, expect, it, vi } from "vitest";
import { IntegrationAuthError } from "../core/errors.js";
import * as importRunner from "../core/import-runner.js";
import { TEST_POD_ROOT, TEST_PROFILE_DOC, TEST_WEBID } from "../core/testing.js";
import type { ConnectorState, IntegrationAdapter } from "../core/types.js";
import { githubAdapter } from "../github/adapter.js";
import * as registry from "../registry.js";
import { DEVICES, LOGIN, VESYNC_API } from "../vesync/api.js";
import { VeSyncAuthError } from "../vesync/errors.js";
import { type CliOptions, EXIT_CODES, parseImportArgs, runCli } from "./cli.js";
import * as config from "./config.js";
import * as loopback from "./loopback.js";
import * as podAuth from "./pod-auth.js";
import * as state from "./state.js";
import { hashVeSyncPassword } from "./vesync-auth.js";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const checkpoint: ConnectorState = {
  connectedAt: "2026-10-25T00:00:00.000Z",
  lastSync: "2026-10-25T01:00:00.000Z",
  lastOutcome: "success",
  counts: { documents: 1, items: 2, skipped: 0 },
};
const report = {
  adapterId: "fixture",
  mode: "live",
  written: [],
  categories: [],
  indexUrl: "",
} as const;
type Run = (options: importRunner.RunImportOptions) => Promise<void>;
/** The CLI's real wiring around a replaced Pod login, checkpoint store, registry and adapter run. */
function harness(run: Run, adapter?: IntegrationAdapter) {
  vi.spyOn(config, "readNodeConfig").mockResolvedValue({
    webId: TEST_WEBID,
    podRoot: TEST_POD_ROOT,
    profileDocumentUrl: TEST_PROFILE_DOC,
    oidcIssuer: "https://issuer.test/",
    clientId: "synthetic-client",
    clientSecret: "synthetic-secret",
    connectors: {},
  });
  vi.spyOn(podAuth, "createClientCredentialsFetch").mockResolvedValue(vi.fn<typeof fetch>());
  const write = vi.fn(async (_state: unknown, _writer?: unknown) => undefined);
  vi.spyOn(state, "createStateStore").mockReturnValue({
    url: `${TEST_POD_ROOT}state.json`,
    read: async () => undefined,
    write,
  });
  vi.spyOn(loopback, "authorizeLoopback").mockResolvedValue({
    accessToken: "synthetic-token",
    tokenType: "Bearer",
  });
  if (adapter) {
    const actual = registry.createRegistry();
    vi.spyOn(registry, "createRegistry").mockReturnValue({ ...actual, adapterById: () => adapter });
  }
  vi.spyOn(importRunner, "runImport").mockImplementation(async (options) => {
    await run(options);
    return report;
  });
  const stdout = vi.fn<(message: string) => void>();
  const stderr = vi.fn<(message: string) => void>();
  const options: CliOptions = {
    stdout,
    stderr,
    verifyPrivateDestination: async () => true,
    confirmPrivateWrite: async () => true,
  };
  return { write, stdout, stderr, options };
}
const vesyncCredentials = async () => ({
  email: "synthetic@example.invalid",
  passwordHash: hashVeSyncPassword("synthetic"),
});

describe("CLI source transport signals", () => {
  it("adds no signal of its own to API requests but bounds signal-less token requests", async () => {
    const target = "https://api.github.com/user";
    const tokenEndpoint = githubAdapter.oauth?.tokenEndpoint as string;
    const adapter: IntegrationAdapter = {
      ...githubAdapter,
      createSourceAuth: (_config, _token, fetch) => ({ fetch }),
    };
    const h = harness(async (run) => {
      await run.sourceAuth?.fetch(target);
      await run.sourceAuth?.fetch(new Request(target));
      await run.sourceAuth?.fetch(tokenEndpoint, { method: "POST" });
      run.onState?.(checkpoint);
    }, adapter);
    const sourceTransport = vi.fn<typeof fetch>(async () => Response.json({}));
    expect(await runCli(["import", "github"], { ...h.options, sourceTransport })).toBe(
      EXIT_CODES.success,
    );
    const signals = sourceTransport.mock.calls.map(([, init]) => init?.signal);
    expect(signals[0]).toBeUndefined();
    expect(signals[1]).toBeInstanceOf(AbortSignal);
    expect(signals[2]).toBeInstanceOf(AbortSignal);
    expect(sourceTransport.mock.calls[2]?.[1]?.method).toBe("POST");
  });
});

describe("CLI checkpoint and failure handling", () => {
  it("writes a public-ok connector's checkpoint without the private-destination gate", async () => {
    // "toy" is the fixture id the test policy classifies as public-ok.
    const adapter = { ...githubAdapter, metadata: { ...githubAdapter.metadata, id: "toy" } };
    const h = harness(async (run) => run.onState?.(checkpoint), adapter);
    const verifyPrivateDestination = vi.fn(async () => true);
    expect(await runCli(["import", "toy"], { ...h.options, verifyPrivateDestination })).toBe(
      EXIT_CODES.success,
    );
    expect(h.write).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ lastOutcome: "success" }),
      undefined,
    );
    expect(verifyPrivateDestination).not.toHaveBeenCalled();
  });
  it.each([
    ["a VeSync login rejection", () => new VeSyncAuthError(), "VeSync login failed"],
    [
      "a revoked grant",
      () => new IntegrationAuthError("github", "reauthorise"),
      "Reconnect this source account.",
    ],
    [
      "another source authentication failure",
      () => new IntegrationAuthError("github", "exchange-failed"),
      "Source authentication failed.",
    ],
  ])("reports %s from an adapter run with the auth exit code", async (_name, failure, text) => {
    const h = harness(async () => {
      throw failure();
    }, githubAdapter);
    const sourceTransport = vi.fn<typeof fetch>();
    expect(await runCli(["import", "github"], { ...h.options, sourceTransport })).toBe(
      EXIT_CODES.auth,
    );
    expect(h.stderr.mock.calls.flat().join("")).toContain(text);
    expect(h.write).not.toHaveBeenCalled();
  });
});

describe("VeSync CLI edges", () => {
  it("reads credentials from the environment and uses the platform fetch by default", async () => {
    vi.stubEnv("VESYNC_EMAIL", "synthetic@example.invalid");
    vi.stubEnv("VESYNC_PASSWORD", "synthetic");
    const platformFetch = vi.fn<typeof fetch>(async (input) =>
      String(input) === VESYNC_API + LOGIN
        ? Response.json({ code: 0, result: { token: "t", accountID: "a" } })
        : Response.json({ code: 0, result: { list: [] } }),
    );
    vi.stubGlobal("fetch", platformFetch);
    let answer: Response | undefined;
    const h = harness(async (run) => {
      answer = await run.sourceAuth?.fetch(VESYNC_API + DEVICES, { method: "POST", body: "{}" });
      run.onState?.(checkpoint);
    });
    expect(await runCli(["import", "vesync"], h.options)).toBe(EXIT_CODES.success);
    expect(platformFetch.mock.calls.map(([input]) => String(input))).toEqual([
      VESYNC_API + LOGIN,
      VESYNC_API + DEVICES,
    ]);
    expect(answer?.ok).toBe(true);
    expect(env.VESYNC_PASSWORD).toBeUndefined();
    expect(JSON.stringify(platformFetch.mock.calls)).not.toContain('"synthetic"');
  });
  it("reports a credential rejection before any import", async () => {
    const run = vi.fn();
    const h = harness(run);
    expect(
      await runCli(["import", "vesync"], {
        ...h.options,
        vesyncCredentials: async () => {
          throw new VeSyncAuthError();
        },
      }),
    ).toBe(EXIT_CODES.auth);
    expect(run).not.toHaveBeenCalled();
    expect(h.stderr.mock.calls.flat().join("")).toContain("VeSync login failed");
  });
  it("writes no checkpoint when a run fails before reporting any state", async () => {
    const h = harness(async () => {
      throw new Error("synthetic-private-error");
    });
    expect(await runCli(["import", "vesync"], { ...h.options, vesyncCredentials })).toBe(
      EXIT_CODES.import,
    );
    expect(h.write).not.toHaveBeenCalled();
    expect(h.stderr.mock.calls.flat().join("")).not.toContain("synthetic-private-error");
  });
  it("keeps a permanent failure's class when the failure checkpoint cannot be written either", async () => {
    const h = harness(async (run) => {
      run.onState?.(checkpoint);
      throw new VeSyncAuthError();
    });
    h.write.mockRejectedValue(new Error("synthetic-private-error"));
    expect(await runCli(["import", "vesync"], { ...h.options, vesyncCredentials })).toBe(
      EXIT_CODES.auth,
    );
    expect(h.write).toHaveBeenCalledOnce();
  });
  it("reports cancellation, not the run's error, when watch mode is stopped mid-run", async () => {
    const controller = new AbortController();
    const h = harness(async () => {
      controller.abort();
      throw new Error("synthetic-private-error");
    });
    const sleep = vi.fn();
    expect(
      await runCli(["import", "vesync", "--watch", "5"], {
        ...h.options,
        vesyncCredentials,
        signal: controller.signal,
        sleep,
      }),
    ).toBe(EXIT_CODES.cancelled);
    expect(sleep).not.toHaveBeenCalled();
    expect(h.stderr.mock.calls.flat().join("")).not.toContain("Retrying");
  });
  it.each([
    ["blank", "   "],
    ["over 400 characters", `vesync-${"a".repeat(64)}=${"x".repeat(400)}`],
    ["carrying a control character", "Office\u0007"],
  ])("rejects a room label that is %s", (_name, label) => {
    expect(() => parseImportArgs(["import", "vesync", "--room", label])).toThrow(
      "Invalid room label.",
    );
  });
});
