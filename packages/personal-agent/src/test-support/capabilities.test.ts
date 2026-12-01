// AUTHORED-BY Claude Opus 5.5 (Brief 60-80e)
// AUTHORED-BY Codex GPT-6 (review fixes, round 2)
import { EventEmitter } from "node:events";
import type { Server } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  type CapabilityProbe,
  describeMissing,
  environmentErrorIn,
  probeCapabilities,
  SANDBOX_ENV,
  sandboxedRun,
} from "./capabilities.js";
import { summarise, type TestOutcome } from "./capability-reporter.js";

function eperm(message: string, syscall: string): NodeJS.ErrnoException {
  return Object.assign(new Error(message), { code: "EPERM", errno: -1, syscall });
}

/** A server whose listen fails the way a sandbox makes it fail: an async EPERM error event. */
function refusingServer(): Server {
  const s = new EventEmitter() as unknown as Server;
  (s as unknown as { listen: () => Server }).listen = () => {
    process.nextTick(() =>
      s.emit("error", eperm("listen EPERM: operation not permitted 127.0.0.1:0", "listen")),
    );
    return s;
  };
  return s;
}

const refusedSpawn = ((file: string) => ({
  pid: 0,
  output: [null, null, null],
  stdout: null,
  stderr: null,
  status: null,
  signal: null,
  error: eperm(`spawnSync ${file} EPERM`, `spawnSync ${file}`),
})) as unknown as typeof import("node:child_process").spawnSync;

const available: CapabilityProbe = { listen: { available: true }, spawn: { available: true } };
const noListen: CapabilityProbe = {
  listen: {
    available: false,
    code: "EPERM",
    detail: "listen EPERM: operation not permitted 127.0.0.1:0",
  },
  spawn: { available: true },
};

describe("capability probe", () => {
  it("returns one well-formed status per capability from the real primitives", async () => {
    // This file declares no capability, so it holds in a sandbox too: either outcome is valid,
    // but an unavailable capability always carries a code and a detail.
    const probe = await probeCapabilities();
    expect(Object.keys(probe).sort()).toEqual(["listen", "spawn"]);
    for (const status of Object.values(probe))
      if (!status.available) {
        expect(status.code).toMatch(/\S/);
        expect(status.detail).toMatch(/\S/);
      }
  });

  it("reports a listen refusal with its code and message", async () => {
    const probe = await probeCapabilities({
      createServer: refusingServer,
      spawnSync: refusedSpawn,
    });
    expect(probe.listen).toEqual({
      available: false,
      code: "EPERM",
      detail: "listen EPERM: operation not permitted 127.0.0.1:0",
    });
    expect(describeMissing("listen", probe.listen)).toBe(
      "sandbox forbids listen: EPERM (listen EPERM: operation not permitted 127.0.0.1:0)",
    );
  });

  it("reports a spawn refusal, a synchronous throw and a failing child", async () => {
    const probe = await probeCapabilities({
      createServer: refusingServer,
      spawnSync: refusedSpawn,
    });
    expect(probe.spawn).toMatchObject({ available: false, code: "EPERM" });
    expect(probe.spawn.available ? "" : probe.spawn.detail).toMatch(/^spawnSync .* EPERM$/);

    const throwing = (() => {
      throw eperm("spawn EPERM", "spawn");
    }) as unknown as typeof import("node:child_process").spawnSync;
    const t = await probeCapabilities({ createServer: refusingServer, spawnSync: throwing });
    expect(t.spawn).toEqual({ available: false, code: "EPERM", detail: "spawn EPERM" });

    const killed = (() => ({
      pid: 1,
      output: [],
      stdout: null,
      stderr: null,
      status: null,
      signal: "SIGSYS",
    })) as unknown as typeof import("node:child_process").spawnSync;
    const k = await probeCapabilities({ createServer: refusingServer, spawnSync: killed });
    expect(k.spawn).toMatchObject({ available: false, code: "SIGSYS" });
  });

  it("reports a listener that never answers as unavailable after the timeout", async () => {
    const silent = () => {
      const s = new EventEmitter() as unknown as Server;
      (s as unknown as { listen: () => Server }).listen = () => s;
      return s;
    };
    const probe = await probeCapabilities({
      timeoutMs: 20,
      createServer: silent,
      spawnSync: refusedSpawn,
    });
    expect(probe.listen).toMatchObject({ available: false, code: "ETIMEDOUT" });
  });

  it("reports a synchronous listen throw", async () => {
    const throwing = () => {
      throw eperm("listen EPERM", "listen");
    };
    const probe = await probeCapabilities({ createServer: throwing, spawnSync: refusedSpawn });
    expect(probe.listen).toEqual({ available: false, code: "EPERM", detail: "listen EPERM" });
  });
});

describe("sandboxed-run marker", () => {
  it("is set only by the exact value 1 and refuses anything else", () => {
    expect(sandboxedRun({})).toBe(false);
    expect(sandboxedRun({ [SANDBOX_ENV]: "" })).toBe(false);
    expect(sandboxedRun({ [SANDBOX_ENV]: "1" })).toBe(true);
    for (const v of ["0", "true", "yes", " 1", "1 "])
      expect(() => sandboxedRun({ [SANDBOX_ENV]: v })).toThrow(/must be unset or exactly "1"/);
  });
});

describe("needs()", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  // needs() reads the run's provided probe; these cases replace it through vitest's inject.
  async function guardWith(probe: CapabilityProbe, ...caps: ("listen" | "spawn")[]) {
    vi.resetModules();
    vi.doMock("vitest", async (orig) => ({
      ...(await orig<typeof import("vitest")>()),
      inject: () => probe,
    }));
    try {
      const { needs: fresh } = await import("./requires.js");
      return fresh(...caps);
    } finally {
      vi.doUnmock("vitest");
    }
  }

  it("passes when the capability is available", async () => {
    const skip = vi.fn();
    await (await guardWith(available, "listen", "spawn"))({ skip: skip as never });
    expect(skip).not.toHaveBeenCalled();
  });

  it("fails loudly with the reason when a capability is missing and the run is not sandboxed", async () => {
    vi.stubEnv(SANDBOX_ENV, "");
    const skip = vi.fn();
    await expect((await guardWith(noListen, "listen"))({ skip: skip as never })).rejects.toThrow(
      /^sandbox forbids listen: EPERM \(listen EPERM: operation not permitted 127\.0\.0\.1:0\)\. This test needs a listening socket on 127\.0\.0\.1\..*AWP_TEST_SANDBOXED=1/,
    );
    expect(skip).not.toHaveBeenCalled();
  });

  it("records the test as not run, with the reason, only when the run is marked sandboxed", async () => {
    vi.stubEnv(SANDBOX_ENV, "1");
    const skip = vi.fn(() => {
      throw new Error("skipped");
    });
    await expect(
      (await guardWith(noListen, "spawn", "listen"))({ skip: skip as never }),
    ).rejects.toThrow("skipped");
    expect(skip).toHaveBeenCalledWith(
      "sandbox forbids listen: EPERM (listen EPERM: operation not permitted 127.0.0.1:0) [AWP_TEST_SANDBOXED=1: not run]",
    );
  });

  it("still fails a sandboxed run when the probe failed for a reason other than a permission denial", async () => {
    vi.stubEnv(SANDBOX_ENV, "1");
    const skip = vi.fn();
    const odd: CapabilityProbe[] = [
      {
        listen: { available: false, code: "ETIMEDOUT", detail: "listen did not complete" },
        spawn: { available: true },
      },
      {
        listen: { available: true },
        spawn: { available: false, code: "exit-1", detail: "a child ended with status 1" },
      },
    ];
    for (const probe of odd)
      await expect(
        (await guardWith(probe, "listen", "spawn"))({ skip: skip as never }),
      ).rejects.toThrow(
        /not a permission denial \(EPERM or EACCES\), so it fails even with AWP_TEST_SANDBOXED=1/,
      );
    // A denial beside an unexpected failure does not excuse the unexpected one.
    const mixed: CapabilityProbe = {
      listen: noListen.listen,
      spawn: { available: false, code: "SIGSYS", detail: "killed" },
    };
    await expect(
      (await guardWith(mixed, "listen", "spawn"))({ skip: skip as never }),
    ).rejects.toThrow(/sandbox forbids spawn: SIGSYS/);
    expect(skip).not.toHaveBeenCalled();
    // EACCES is a permission denial like EPERM.
    const eacces: CapabilityProbe = {
      listen: { available: true },
      spawn: { available: false, code: "EACCES", detail: "spawnSync node EACCES" },
    };
    const skipped = vi.fn(() => {
      throw new Error("skipped");
    });
    await expect((await guardWith(eacces, "spawn"))({ skip: skipped as never })).rejects.toThrow(
      "skipped",
    );
    expect(skipped).toHaveBeenCalledOnce();
  });

  it("refuses a malformed marker instead of guessing", async () => {
    vi.stubEnv(SANDBOX_ENV, "true");
    await expect((await guardWith(noListen, "listen"))({ skip: vi.fn() as never })).rejects.toThrow(
      /must be unset or exactly "1"/,
    );
  });
});

describe("environment error classification", () => {
  it("recognises listen and spawn refusals and nothing else", () => {
    expect(environmentErrorIn("listen EPERM: operation not permitted 127.0.0.1:4000")).toBe(
      "listen",
    );
    expect(environmentErrorIn("spawnSync mkfifo EPERM")).toBe("spawn");
    expect(environmentErrorIn("spawn EACCES")).toBe("spawn");
    expect(environmentErrorIn("spawnSync /tmp/x/sparq-policy-decide EPERM")).toBe("spawn");
    expect(environmentErrorIn("EPERM: operation not permitted, open '/x'")).toBeUndefined();
    expect(environmentErrorIn("listen EADDRINUSE: address already in use")).toBeUndefined();
    expect(environmentErrorIn("expected 1 to be 2")).toBeUndefined();
  });
});

describe("run summary", () => {
  const t = (o: Partial<TestOutcome> & { name: string }): TestOutcome => ({
    state: "passed",
    errors: [],
    ...o,
  });

  it("prints nothing when every capability is present and nothing was refused", () => {
    expect(summarise(available, false, [t({ name: "a" })], [])).toEqual([]);
  });

  it("names the missing capability even when no test needed it", () => {
    const lines = summarise(noListen, false, [t({ name: "a" })], []);
    expect(lines).toContain(
      "  listen: sandbox forbids listen: EPERM (listen EPERM: operation not permitted 127.0.0.1:0)",
    );
    expect(lines).toContain("  spawn: available");
  });

  it("lists not-run, declared and undeclared environment failures separately", () => {
    const lines = summarise(
      noListen,
      true,
      [
        t({ name: "f > skipped", state: "skipped", note: "sandbox forbids listen: EPERM (x)" }),
        t({ name: "f > plain skip", state: "skipped", note: "other" }),
        t({ name: "f > declared", state: "failed", errors: ["sandbox forbids spawn: EPERM (y)"] }),
        t({ name: "f > undeclared", state: "failed", errors: ["spawnSync mkfifo EPERM"] }),
        t({ name: "f > ordinary", state: "failed", errors: ["expected 1 to be 2"] }),
      ],
      ["listen EPERM: operation not permitted 127.0.0.1:1\n    at stack", "boom"],
    );
    const text = lines.join("\n");
    expect(text).toContain("AWP_TEST_SANDBOXED=1: 1 test(s) did NOT run:\n  - f > skipped");
    expect(text).toContain(
      "1 test(s) FAILED because a capability they need is missing:\n  - f > declared",
    );
    expect(text).toContain("hit a listen/spawn refusal during execution:\n  - f > undeclared");
    expect(text).toContain(
      "1 unhandled error(s) show a listen/spawn refusal:\n  - listen EPERM: operation not permitted 127.0.0.1:1",
    );
    expect(text).not.toContain("plain skip");
    expect(text).not.toContain("ordinary");
    expect(text).toContain("must run elsewhere");
  });

  it("suggests the sandbox marker when every probe failure was a permission denial", () => {
    const probe: CapabilityProbe = {
      listen: noListen.listen,
      spawn: { available: false, code: "EACCES", detail: "spawnSync node EACCES" },
    };
    const text = summarise(
      probe,
      false,
      [t({ name: "f > declared", state: "failed", errors: ["sandbox forbids listen: EPERM (x)"] })],
      [],
    ).join("\n");
    expect(text).toContain("(set AWP_TEST_SANDBOXED=1 to record them as not run)");
  });

  it("reports a listen timeout without suggesting the sandbox marker, even beside a denial", () => {
    const listen = {
      available: false,
      code: "ETIMEDOUT",
      detail: "listen did not complete",
    } as const;
    const declared = t({
      name: "f > needs listen",
      state: "failed",
      errors: [describeMissing("listen", listen)],
    });
    const deniedSpawn = {
      available: false,
      code: "EACCES",
      detail: "spawnSync node EACCES",
    } as const;
    for (const spawn of [available.spawn, deniedSpawn]) {
      const text = summarise({ listen, spawn }, false, [declared], []).join("\n");
      expect(text).toContain("ETIMEDOUT");
      expect(text).toContain("f > needs listen");
      expect(text).not.toContain("AWP_TEST_SANDBOXED=1");
      expect(text).toContain("The capability probe failed for a non-permission reason");
    }
  });

  it("reports a missing probe without suggesting the sandbox marker", () => {
    const text = summarise(
      undefined,
      false,
      [t({ name: "f > declared", state: "failed", errors: ["sandbox forbids listen: EPERM (x)"] })],
      [],
    ).join("\n");
    expect(text).toContain("not probed");
    expect(text).toContain("f > declared");
    expect(text).not.toContain("AWP_TEST_SANDBOXED=1");
  });
});
