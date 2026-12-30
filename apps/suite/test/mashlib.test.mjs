// AUTHORED-BY GPT-6.3 Astra (OpenAI Codex)
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mashlibHost } from "../e2e/live/mashlib.mjs";

let root;
let scratch;
const download = vi.fn();

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "test-mashlib-"));
  scratch = await mkdtemp(join(root, "run-"));
  vi.stubEnv("TMPDIR", root);
  vi.stubEnv("SUITE_MASHLIB_DIST", "");
  vi.stubGlobal("fetch", download.mockReset());
});

afterEach(async () => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

async function request(host, url, method = "GET") {
  const reply = {
    writeHead(status, headers) {
      this.status = status;
      this.type = headers?.["content-type"];
      return this;
    },
    end(body) {
      this.body = body?.toString();
    },
  };
  await host({ url, method }, reply);
  return reply;
}

it("serves only flat browser assets from a local dist without reaching npm", async () => {
  vi.stubEnv("SUITE_MASHLIB_DIST", root);
  const host = mashlibHost(scratch);
  await writeFile(join(root, "browse.html"), "browse");
  await writeFile(join(root, "410.js"), "chunk");
  await writeFile(join(root, "mash.css"), "sheet");
  expect(await request(host, "/browse.html?uri=https%3A%2F%2Fpod.test")).toMatchObject({
    status: 200,
    type: "text/html",
    body: "browse",
  });
  expect(await request(host, "/410.js")).toMatchObject({ type: "text/javascript", body: "chunk" });
  expect(await request(host, "/mash.css", "HEAD")).toMatchObject({
    type: "text/css",
    body: undefined,
  });
  expect((await request(host, "/missing.js")).status).toBe(404);
  expect((await request(host, "/browse.html", "PUT")).status).toBe(405);
  expect(download).not.toHaveBeenCalled();
});

it("waits for a browser asset, checks the release and reuses only intact downloads", async () => {
  const dist = join(root, "package/dist");
  await mkdir(dist, { recursive: true });
  await writeFile(join(dist, "mashlib.js"), "bundle");
  const archive = execFileSync("tar", ["-czf", "-", "-C", root, "package"]);
  const release = {
    version: "test",
    sha512: createHash("sha512").update(archive).digest("base64"),
  };
  download.mockImplementation(() => new Response(archive));
  const host = mashlibHost(scratch, release);
  for (const url of ["/../mashlib.js", "/%2e%2e/mashlib.js", "/key.pem", "/package.json"])
    expect((await request(host, url)).status).toBe(404);
  expect(download).not.toHaveBeenCalled();
  const replies = await Promise.all([request(host, "/mashlib.js"), request(host, "/mashlib.js")]);
  expect(replies.map(({ body }) => body)).toEqual(["bundle", "bundle"]);
  const cache = join(root, "suite-mashlib-test.tgz");
  expect(await readFile(cache)).toEqual(archive);
  const next = async () => mashlibHost(await mkdtemp(join(root, "run-")), release);
  expect((await request(await next(), "/mashlib.js")).body).toBe("bundle");
  expect(download).toHaveBeenCalledOnce();
  await writeFile(cache, "damaged");
  expect((await request(await next(), "/mashlib.js")).body).toBe("bundle");
  expect(download).toHaveBeenCalledTimes(2);
});

it("refuses a failed download or the wrong bytes before caching or extracting them", async () => {
  download
    .mockResolvedValueOnce(new Response("", { status: 503 }))
    .mockResolvedValueOnce(new Response("bad"));
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    for (const error of ["503", "SHA-512"]) {
      expect((await request(mashlibHost(scratch), "/browse.html")).status).toBe(500);
      expect(log).toHaveBeenLastCalledWith(expect.stringContaining(error));
    }
    expect(download).toHaveBeenCalledWith(
      "https://registry.npmjs.org/mashlib/-/mashlib-3.1.2.tgz",
      expect.objectContaining({ redirect: "error" }),
    );
    await expect(readFile(join(root, "suite-mashlib-3.1.2.tgz"))).rejects.toMatchObject({
      code: "ENOENT",
    });
  } finally {
    log.mockRestore();
  }
});
