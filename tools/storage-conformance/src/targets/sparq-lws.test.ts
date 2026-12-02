// AUTHORED-BY Claude Opus 5.5
import { spawn } from "node:child_process";
import { chmod, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test } from "vitest";
import { runTarget } from "../harness.js";
import { casesFor } from "../sparq-cases.js";
import { selectTargets } from "./index.js";
import {
  SPARQ_LWS_BIN,
  sparqLwsEnvironment,
  sparqLwsTarget,
  terminate,
  waitReady,
} from "./sparq-lws.js";

const cleanup: string[] = [];
afterEach(async () => {
  for (const path of cleanup.splice(0)) await rm(path, { recursive: true, force: true });
});

/** A stand-in "binary": serves readiness on the configured port, records its environment. */
async function fakeBinary(readyStatus: number): Promise<{ bin: string; log: string }> {
  const directory = await mkdtemp(join(tmpdir(), "fake-sparq-lws-"));
  cleanup.push(directory);
  const bin = join(directory, "sparq-lws-core");
  const log = join(directory, "env.json");
  await writeFile(
    bin,
    `#!/usr/bin/env node
const http = require("node:http");
require("node:fs").writeFileSync(${JSON.stringify(log)}, JSON.stringify(process.env));
http.createServer((req, res) => { res.writeHead(req.url === "/readyz" ? ${readyStatus} : 404); res.end(); })
  .listen(Number(process.env.SOLID_SERVER_PORT), "127.0.0.1");
`,
  );
  await chmod(bin, 0o755);
  return { bin, log };
}

test("without $SPARQ_LWS_BIN the target skips cleanly and never starts", async () => {
  const target = sparqLwsTarget({});
  expect(target.unavailable?.()).toBe(`target-unavailable:${SPARQ_LWS_BIN}`);
  expect(await runTarget(target, casesFor(target.name))).toEqual({
    target: "sparq-lws",
    results: [
      { test: "start", status: "skip", feature: null, reason: "target-unavailable:SPARQ_LWS_BIN" },
    ],
  });
  expect(selectTargets("sparq-lws").map((item) => item.name)).toEqual(["sparq-lws"]);
  expect(sparqLwsTarget({ [SPARQ_LWS_BIN]: "/bin/x" }).unavailable?.()).toBeNull();
});

test("the server environment selects LWS, embedded storage and loopback, and drops secrets", () => {
  const env = sparqLwsEnvironment("http://127.0.0.1:9/", 9, "/data", {
    PATH: "/bin",
    RUST_LOG: "info",
    AWS_SECRET_ACCESS_KEY: "secret",
  });
  expect(env).toEqual({
    PATH: "/bin",
    RUST_LOG: "info",
    SOLID_SERVER_PROTOCOL: "lws",
    PSS_SPARQ_BACKEND: "embedded",
    SOLID_SERVER_ALLOW_LOOPBACK: "1",
    SOLID_SERVER_BASE_URL: "http://127.0.0.1:9/",
    SOLID_SERVER_PORT: "9",
    PORT: "9",
    SOLID_SERVER_DATA_DIR: "/data",
    SOLID_SERVER_SEED_CONFORMANCE: "1",
  });
  expect(sparqLwsEnvironment("http://127.0.0.1:9/", 9, "/d", {})).not.toHaveProperty("PATH");
});

test("start refuses a relative or non-executable binary", async () => {
  await expect(sparqLwsTarget({ [SPARQ_LWS_BIN]: "sparq" }).start()).rejects.toThrow("absolute");
  await expect(
    sparqLwsTarget({ [SPARQ_LWS_BIN]: join(tmpdir(), "missing-sparq-lws") }).start(),
  ).rejects.toThrow();
});

test("a started binary that cannot authenticate is stopped and its data removed", async () => {
  const { bin, log } = await fakeBinary(200);
  const before = (await readdir(tmpdir())).filter((name) =>
    name.startsWith("storage-conformance-sparq-lws-"),
  );
  const report = await runTarget(
    sparqLwsTarget({ [SPARQ_LWS_BIN]: bin, PATH: process.env.PATH }),
    casesFor("sparq-lws"),
  );
  expect(report.results).toEqual([
    { test: "start", status: "fail", feature: null, reason: "start-failed" },
  ]);
  const env = JSON.parse(await import("node:fs").then((fs) => fs.readFileSync(log, "utf8")));
  expect(env.SOLID_SERVER_PROTOCOL).toBe("lws");
  const after = (await readdir(tmpdir())).filter((name) =>
    name.startsWith("storage-conformance-sparq-lws-"),
  );
  expect(after.sort()).toEqual(before.sort());
}, 60_000);

test("readiness waits for 200 and fails fast when the process exits", async () => {
  let calls = 0;
  await waitReady(
    "http://ready.example/readyz",
    { exitCode: null, signalCode: null },
    {
      intervalMs: 1,
      transport: async () => {
        calls++;
        if (calls === 1) throw new TypeError("refused");
        return new Response(null, { status: calls === 2 ? 503 : 200 });
      },
    },
  );
  expect(calls).toBe(3);
  await expect(
    waitReady("http://ready.example/readyz", { exitCode: 1, signalCode: null }),
  ).rejects.toThrow("exited");
  await expect(
    waitReady(
      "http://ready.example/readyz",
      { exitCode: null, signalCode: null },
      { timeoutMs: 5, intervalMs: 1, transport: async () => new Response(null, { status: 503 }) },
    ),
  ).rejects.toThrow("ready");
});

test("terminate escalates to SIGKILL and is idempotent", async () => {
  const stubborn = spawn(
    process.execPath,
    ["-e", "process.on('SIGTERM', () => {}); setInterval(() => {}, 1000); console.log('up')"],
    { stdio: ["ignore", "pipe", "ignore"] },
  );
  await new Promise((resolve) => stubborn.stdout?.once("data", resolve));
  await terminate(stubborn, 50);
  expect(stubborn.signalCode).toBe("SIGKILL");
  await terminate(stubborn, 50);
});
