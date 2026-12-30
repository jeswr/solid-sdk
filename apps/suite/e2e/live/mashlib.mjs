// AUTHORED-BY GPT-6.3 Astra (OpenAI Codex)
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile, rename, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";

// The npm tarball, without installing a package or running any of its scripts.
const MASHLIB = {
  version: "3.1.2",
  sha512:
    "m0UYjVwDmDugzQUP6n4baK5NVM0joFUkOkCDX5bQBddOYYTrOgcW4KdVsILijzc1z85RhfvRO5JwYT+GFAJMSA==",
};

async function dist(scratch, { version, sha512 }) {
  if (process.env.SUITE_MASHLIB_DIST) return process.env.SUITE_MASHLIB_DIST;
  const name = `mashlib-${version}.tgz`;
  const cache = join(tmpdir(), `suite-${name}`);
  const valid = (bytes) => createHash("sha512").update(bytes).digest("base64") === sha512;
  let archive = existsSync(cache) && (await readFile(cache));
  if (!archive || !valid(archive)) {
    const response = await fetch(`https://registry.npmjs.org/mashlib/-/${name}`, {
      redirect: "error",
      signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) throw new Error(`${name} download returned ${response.status}`);
    archive = await response.bytes();
    if (!valid(archive)) throw new Error(`${name} failed its SHA-512 check`);
    // Publish the complete file in one step, even when two stacks start together.
    const file = join(scratch, name);
    await writeFile(file, archive);
    await rename(file, cache);
  }
  execFileSync("tar", ["-xzf", "-", "-C", scratch, "package/dist"], { input: archive });
  return join(scratch, "package/dist");
}

/** Only a request for a SolidOS asset needs the download. All pages share one extraction. */
export function mashlibHost(scratch, release = MASHLIB) {
  let directory;
  const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" };
  return async (request, response) => {
    if (request.method !== "GET" && request.method !== "HEAD") return response.writeHead(405).end();
    const path = request.url.split("?")[0];
    // dist is flat. In particular, never serve the test certificate or key beside it.
    if (!/^\/[\w.-]+\.(html|js|css)$/.test(path)) return response.writeHead(404).end();
    try {
      directory ??= dist(scratch, release);
      const body = await readFile(join(await directory, path));
      response.writeHead(200, { "content-type": types[extname(path)] });
      response.end(request.method === "HEAD" ? undefined : body);
    } catch (error) {
      if (error.code === "ENOENT") return response.writeHead(404).end();
      console.error(`Could not serve SolidOS: ${error.message}`);
      response.writeHead(500).end();
    }
  };
}
