// AUTHORED-BY Claude Fable 5.2
import { chmod, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { runTarget, TargetUnavailableError } from "../harness.js";
import { selectTargets } from "./index.js";
import { launchSparqLws, sparqLwsConfig, sparqLwsTarget } from "./sparq-lws.js";

// A stand-in for the native binary: it listens where it is told and records what it was given.
const FAKE = `#!${process.execPath}
const { createServer } = require("node:http");
const { appendFileSync } = require("node:fs");
const { join } = require("node:path");
const mode = process.argv[2] ?? "serve";
appendFileSync(join(process.env.SOLID_SERVER_DATA_DIR, "launches.jsonl"),
  JSON.stringify({ env: process.env, args: process.argv.slice(2) }) + "\\n");
if (mode === "exit") process.exit(3);
createServer((request, response) => {
  if (mode === "unready" || request.url !== (process.env.FAKE_READY ?? "/readyz")) {
    response.writeHead(503).end();
    return;
  }
  response.writeHead(200).end("ok");
}).listen(Number(process.env.PORT), "127.0.0.1");
`;

let directory: string;
let bin: string;
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "sparq-lws-test-"));
  bin = join(directory, "fake-sparq-lws");
  await writeFile(bin, FAKE);
  await chmod(bin, 0o755);
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(directory, { recursive: true, force: true });
});

async function port(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as { port: number };
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
}

async function launches() {
  const text = await readFile(join(directory, "launches.jsonl"), "utf8");
  return text
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line) as { env: Record<string, string>; args: string[] });
}

test("an unset binary is unavailable; every other setting is validated", () => {
  for (const env of [{}, { SPARQ_LWS_BIN: "" }]) {
    expect(() => sparqLwsConfig(env)).toThrow(TargetUnavailableError);
  }
  try {
    sparqLwsConfig({});
  } catch (error) {
    expect((error as TargetUnavailableError).missing).toBe("SPARQ_LWS_BIN");
  }
  expect(() => sparqLwsConfig({ SPARQ_LWS_BIN: "sparq-lws-core" })).toThrow("absolute path");
  for (const args of ["{", '{"a":1}', "[1]", '"--flag"']) {
    expect(() => sparqLwsConfig({ SPARQ_LWS_BIN: "/bin/x", SPARQ_LWS_ARGS: args })).toThrow(
      "JSON array of strings",
    );
  }
  for (const path of ["readyz", "//other.example/readyz"]) {
    expect(() => sparqLwsConfig({ SPARQ_LWS_BIN: "/bin/x", SPARQ_LWS_READY_PATH: path })).toThrow(
      "SPARQ_LWS_READY_PATH",
    );
  }
  for (const timeout of ["0", "-1", "1.5", "soon"]) {
    expect(() =>
      sparqLwsConfig({ SPARQ_LWS_BIN: "/bin/x", SPARQ_LWS_START_TIMEOUT_MS: timeout }),
    ).toThrow("SPARQ_LWS_START_TIMEOUT_MS");
  }
  expect(sparqLwsConfig({ SPARQ_LWS_BIN: "/bin/x", SPARQ_LWS_ARGS: "" })).toEqual({
    bin: "/bin/x",
    args: [],
    readyPath: "/readyz",
    startTimeoutMs: 30_000,
    passthrough: {},
  });
  expect(
    sparqLwsConfig({
      SPARQ_LWS_BIN: "/bin/x",
      SPARQ_LWS_ARGS: '["--verbose","serve"]',
      SPARQ_LWS_READY_PATH: "/livez",
      SPARQ_LWS_START_TIMEOUT_MS: "1500",
      SOLID_SERVER_TRUSTED_ISSUER: "https://op.example/",
      PSS_EXTRA: "1",
      // The lane's mode cannot be overridden, and unrelated variables are not forwarded.
      SOLID_SERVER_PROTOCOL: "solid",
      PSS_SPARQ_BACKEND: "remote",
      AWS_SECRET_ACCESS_KEY: "secret",
      UNDEFINED: undefined,
    }),
  ).toEqual({
    bin: "/bin/x",
    args: ["--verbose", "serve"],
    readyPath: "/livez",
    startTimeoutMs: 1500,
    passthrough: { SOLID_SERVER_TRUSTED_ISSUER: "https://op.example/", PSS_EXTRA: "1" },
  });
});

test("launch passes the LWS lane environment, waits for readiness, and stops on SIGTERM", async () => {
  vi.stubEnv("AWS_SECRET_ACCESS_KEY", "must-not-leak");
  const config = sparqLwsConfig({
    SPARQ_LWS_BIN: bin,
    SPARQ_LWS_ARGS: '["serve"]',
    SOLID_SERVER_TRUSTED_ISSUER: "https://op.example/",
    SOLID_SERVER_PROTOCOL: "solid",
  });
  const listening = await port();
  const server = await launchSparqLws(config, { dataDir: directory, port: listening });
  expect(server.base).toBe(`http://127.0.0.1:${listening}/`);
  expect((await fetch(new URL("/readyz", server.base))).status).toBe(200);
  await server.stop();
  await server.stop();
  await expect(fetch(new URL("/readyz", server.base))).rejects.toThrow();
  const [launch] = await launches();
  expect(launch?.args).toEqual(["serve"]);
  expect(launch?.env).toMatchObject({
    SOLID_SERVER_PROTOCOL: "lws",
    PSS_SPARQ_BACKEND: "embedded",
    SOLID_SERVER_ALLOW_LOOPBACK: "1",
    SOLID_SERVER_DATA_DIR: directory,
    SOLID_SERVER_BASE_URL: server.base,
    SOLID_SERVER_TRUSTED_ISSUER: "https://op.example/",
    PORT: String(listening),
  });
  expect(launch?.env).not.toHaveProperty("AWS_SECRET_ACCESS_KEY");
});

test("a custom readiness route is honoured and a restart reuses the data directory", async () => {
  vi.stubEnv("HOME", "");
  const config = sparqLwsConfig({ SPARQ_LWS_BIN: bin, SPARQ_LWS_READY_PATH: "/livez" });
  const listening = await port();
  config.passthrough.FAKE_READY = "/livez";
  const first = await launchSparqLws(config, { dataDir: directory, port: listening });
  await first.stop();
  const second = await launchSparqLws(config, { dataDir: directory, port: listening });
  await second.stop();
  const recorded = await launches();
  expect(recorded).toHaveLength(2);
  expect(recorded[1]?.env.SOLID_SERVER_DATA_DIR).toBe(recorded[0]?.env.SOLID_SERVER_DATA_DIR);
});

test("an early exit, a server that never becomes ready and a bad binary all reject", async () => {
  const listening = await port();
  await expect(
    launchSparqLws(sparqLwsConfig({ SPARQ_LWS_BIN: bin, SPARQ_LWS_ARGS: '["exit"]' }), {
      dataDir: directory,
      port: listening,
    }),
  ).rejects.toThrow("exited before becoming ready");
  await expect(
    launchSparqLws(
      sparqLwsConfig({
        SPARQ_LWS_BIN: bin,
        SPARQ_LWS_ARGS: '["unready"]',
        SPARQ_LWS_START_TIMEOUT_MS: "400",
      }),
      { dataDir: directory, port: listening },
    ),
  ).rejects.toThrow("did not become ready");
  // The unready server was stopped: its port is free again.
  const again = await launchSparqLws(sparqLwsConfig({ SPARQ_LWS_BIN: bin }), {
    dataDir: directory,
    port: listening,
  });
  await again.stop();
  await expect(
    launchSparqLws(sparqLwsConfig({ SPARQ_LWS_BIN: join(directory, "missing") }), {
      dataDir: directory,
      port: listening,
    }),
  ).rejects.toThrow();
  const plain = join(directory, "not-executable");
  await writeFile(plain, FAKE);
  await expect(
    launchSparqLws(sparqLwsConfig({ SPARQ_LWS_BIN: plain }), {
      dataDir: directory,
      port: listening,
    }),
  ).rejects.toThrow();
  await expect(
    launchSparqLws(sparqLwsConfig({ SPARQ_LWS_BIN: directory }), {
      dataDir: directory,
      port: listening,
    }),
  ).rejects.toThrow("must be a file");
});

test("the target reports target-unavailable without the binary and is selectable by name", async () => {
  vi.stubEnv("SPARQ_LWS_BIN", "");
  expect(selectTargets("sparq-lws")).toEqual([sparqLwsTarget]);
  expect(await runTarget(sparqLwsTarget, [])).toEqual({
    target: "sparq-lws",
    results: [
      {
        test: "start",
        status: "skip",
        feature: null,
        reason: "target-unavailable:SPARQ_LWS_BIN",
      },
    ],
  });
});

test("a binary that is not an LWS server fails the start and leaves nothing behind", async () => {
  vi.stubEnv("SPARQ_LWS_BIN", bin);
  vi.stubEnv("SPARQ_LWS_ARGS", "");
  vi.stubEnv("SPARQ_LWS_ROOT", "pods/alice/");
  vi.stubEnv("TMPDIR", directory);
  const report = await runTarget(sparqLwsTarget, []);
  expect(report.results).toEqual([
    { test: "start", status: "fail", feature: null, reason: "start-failed" },
  ]);
  // Readiness succeeded, sign-in did not: the process and its data directory are gone.
  expect(
    (await readdir(directory)).filter((name) => name.startsWith("storage-conformance-")),
  ).toEqual([]);
});
