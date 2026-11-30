// AUTHORED-BY Claude Opus 5.5 (Brief 60-80e)
// Test-only helper shared by the package tests; excluded from the build (tsconfig.build.json).
//
// Some tests need two things that sandboxes often forbid: a listening socket on 127.0.0.1 and a
// child process. The vitest global setup probes both once per run and hands the result to every
// worker; tests that need a capability declare it with `needs()` (see requires.ts) and fail with
// the probe's reason instead of an unrelated stack. The capability reporter prints one summary.
import { spawnSync as nodeSpawnSync } from "node:child_process";
import { createServer, type Server } from "node:net";

export type Capability = "listen" | "spawn";

export const CAPABILITIES: readonly Capability[] = ["listen", "spawn"];

export type CapabilityStatus =
  | { readonly available: true }
  | {
      readonly available: false;
      /** The error code (EPERM, EACCES, ...) or a short cause. */
      readonly code: string;
      /** The underlying error message or what the probe observed. */
      readonly detail: string;
    };

export type CapabilityProbe = { readonly [C in Capability]: CapabilityStatus };

/** Marks a run as sandboxed: tests whose capability is missing are recorded as not run. */
export const SANDBOX_ENV = "AWP_TEST_SANDBOXED";

/** Every message about a missing capability starts with this, so the reporter can find it. */
export const MISSING_MARKER = "sandbox forbids";

declare module "vitest" {
  export interface ProvidedContext {
    awpCapabilities: CapabilityProbe;
  }
}

export interface ProbeOptions {
  readonly timeoutMs?: number;
  /** Injected for tests of the probe itself. */
  readonly createServer?: () => Server;
  readonly spawnSync?: typeof nodeSpawnSync;
}

function fromError(err: unknown, fallback: string): CapabilityStatus {
  const e = err as { code?: unknown; message?: unknown } | null;
  const code = typeof e?.code === "string" && e.code !== "" ? e.code : fallback;
  const detail = typeof e?.message === "string" && e.message !== "" ? e.message : String(err);
  return { available: false, code, detail };
}

function probeListen(timeoutMs: number, make: () => Server): Promise<CapabilityStatus> {
  return new Promise((resolve) => {
    let settled = false;
    const settle = (status: CapabilityStatus) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(status);
    };
    const timer = setTimeout(
      () =>
        settle({
          available: false,
          code: "ETIMEDOUT",
          detail: `listen on 127.0.0.1 did not complete within ${timeoutMs} ms`,
        }),
      timeoutMs,
    );
    try {
      const server = make();
      server.once("error", (err) => settle(fromError(err, "listen-error")));
      server.listen(0, "127.0.0.1", () => {
        server.close(() => settle({ available: true }));
      });
    } catch (err) {
      settle(fromError(err, "listen-error"));
    }
  });
}

function probeSpawn(timeoutMs: number, run: typeof nodeSpawnSync): CapabilityStatus {
  try {
    const r = run(process.execPath, ["-e", ""], { stdio: "ignore", timeout: timeoutMs });
    if (r.error) return fromError(r.error, "spawn-error");
    if (r.status !== 0)
      return {
        available: false,
        code: r.signal ?? `exit-${String(r.status)}`,
        detail: `a child \`node -e ""\` ended with ${r.signal ? `signal ${r.signal}` : `status ${String(r.status)}`}`,
      };
    return { available: true };
  } catch (err) {
    return fromError(err, "spawn-error");
  }
}

/** Can this process listen on 127.0.0.1 and start a child process? */
export async function probeCapabilities(options: ProbeOptions = {}): Promise<CapabilityProbe> {
  const timeoutMs = options.timeoutMs ?? 5_000;
  const listen = await probeListen(timeoutMs, options.createServer ?? (() => createServer()));
  const spawn = probeSpawn(timeoutMs, options.spawnSync ?? nodeSpawnSync);
  return { listen, spawn };
}

/** Permission denials: the only probe failures a sandboxed run may record as not run. */
export const PERMISSION_DENIALS: readonly string[] = ["EPERM", "EACCES"];

export function isPermissionDenial(status: CapabilityStatus): boolean {
  return !status.available && PERMISSION_DENIALS.includes(status.code);
}

/** `sandbox forbids listen: EPERM (listen EPERM: operation not permitted 127.0.0.1:0)` */
export function describeMissing(capability: Capability, status: CapabilityStatus): string {
  if (status.available) return `${capability} is available`;
  return `${MISSING_MARKER} ${capability}: ${status.code} (${status.detail})`;
}

/**
 * Whether the operator marked this run as sandboxed. Only the exact value `1` does; any other
 * non-empty value is refused so a typo cannot silently change the outcome.
 */
export function sandboxedRun(env: NodeJS.ProcessEnv = process.env): boolean {
  const value = env[SANDBOX_ENV];
  if (value === undefined || value === "") return false;
  if (value === "1") return true;
  throw new Error(`${SANDBOX_ENV} must be unset or exactly "1"; got ${JSON.stringify(value)}`);
}

/**
 * Errors that a sandbox raises for a listener or a subprocess (`listen EPERM: ...`,
 * `spawnSync mkfifo EPERM`, `spawn EACCES`). Used to point at failures from tests that do not
 * declare the capability they need.
 */
const ENVIRONMENT_ERROR = /\b(listen|spawn(?:Sync)?)\b[^\n]*?\b(EPERM|EACCES)\b/;

export function environmentErrorIn(message: string): Capability | undefined {
  const m = ENVIRONMENT_ERROR.exec(message);
  if (!m) return undefined;
  return m[1] === "listen" ? "listen" : "spawn";
}
