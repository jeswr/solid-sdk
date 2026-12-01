// AUTHORED-BY Claude Opus 5.5 (Brief 60-80e)
import { EventEmitter } from "node:events";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Each fake server answers listen() with the next scripted outcome.
const script = vi.hoisted(() => ({ outcomes: [] as (string | undefined)[], created: 0 }));

vi.mock("node:http", () => ({
  createServer: () => {
    script.created++;
    const s = new EventEmitter() as EventEmitter & {
      listen: (port: number, host: string, cb: () => void) => void;
      close: (cb: () => void) => void;
    };
    s.listen = (port, _host, cb) => {
      const code = script.outcomes.shift();
      process.nextTick(() => {
        if (code === undefined) cb();
        else
          s.emit(
            "error",
            Object.assign(new Error(`listen ${code}: synthetic 127.0.0.1:${port}`), {
              code,
              syscall: "listen",
            }),
          );
      });
    };
    s.close = (cb) => process.nextTick(cb);
    return s;
  },
}));

const { freePort } = await import("./free-port.js");

describe("freePort", () => {
  beforeEach(() => {
    script.outcomes = [];
    script.created = 0;
  });

  it("retries a taken port and returns the first one that binds", async () => {
    script.outcomes = ["EADDRINUSE", "EADDRINUSE", undefined];
    const port = await freePort();
    expect(script.created).toBe(3);
    expect(port).toBeGreaterThanOrEqual(20_000);
    expect(port).toBeLessThan(32_000);
  });

  it("reports a refused listen after one attempt instead of retrying", async () => {
    script.outcomes = ["EPERM", undefined];
    await expect(freePort()).rejects.toThrow(
      /^listen EPERM while looking for a free port \(listen EPERM: synthetic 127\.0\.0\.1:\d+\); a test that listens declares needs\("listen"\)$/,
    );
    expect(script.created).toBe(1);
  });

  it("does not treat an EACCES or an unknown listen error as a taken port", async () => {
    for (const code of ["EACCES", "EADDRNOTAVAIL"]) {
      script.outcomes = [code, undefined];
      script.created = 0;
      await expect(freePort()).rejects.toThrow(new RegExp(`^listen ${code} while looking`));
      expect(script.created).toBe(1);
    }
  });
});
