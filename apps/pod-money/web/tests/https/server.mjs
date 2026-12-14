// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { rmSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setDefaultCACertificates } from "node:tls";
import { build, preview } from "vite";
import { startCss } from "../../../../../packages/app-session/test/standalone/css.mjs";
import { generateClientFiles } from "../../scripts/gen-clientid.mjs";

const origin = new URL(process.env.APP_ORIGIN);
assert.equal(origin.protocol, "https:");
assert.equal(origin.hostname, "127.0.0.1");
const directory = await mkdtemp(join(tmpdir(), "money-https-"));
// Also remove the private fixture key on a fatal listener error.
process.once("exit", () => rmSync(directory, { recursive: true, force: true }));
const publicDir = join(directory, "public");
const outDir = join(directory, "dist");
let host;
let stopCss;
let cssReads = 0;

async function stop() {
  try {
    await host?.close();
    await stopCss?.();
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

try {
  await generateClientFiles(publicDir);
  await build({ publicDir, build: { outDir } });

  const httpsKey = join(directory, "fixture.key");
  const httpsCert = join(directory, "fixture.pem");
  execFileSync(
    "openssl",
    [
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-days",
      "1",
      "-subj",
      "/CN=127.0.0.1",
      "-addext",
      "subjectAltName=IP:127.0.0.1",
      "-keyout",
      httpsKey,
      "-out",
      httpsCert,
    ],
    { stdio: "ignore" },
  );
  const cert = await readFile(httpsCert, "utf8");
  // This dedicated child process only talks to the local host and CSS. CSS
  // itself dereferences the client URL with full certificate verification.
  setDefaultCACertificates([cert]);
  stopCss = await startCss(Number(process.env.CSS_PORT), { httpsKey, httpsCert });
  host = await preview({
    build: { outDir },
    preview: {
      host: origin.hostname,
      port: Number(origin.port),
      strictPort: true,
      https: { key: await readFile(httpsKey), cert },
    },
    plugins: [
      {
        name: "observe-css-client-resolution",
        configurePreviewServer(server) {
          server.middlewares.use((request, response, next) => {
            if (request.url === "/fixture-status") {
              response.setHeader("content-type", "application/json");
              response.end(JSON.stringify({ cssReads }));
              return;
            }
            // The browser also fetches this file. Count only CSS 7's own
            // cross-fetch GET served successfully by the static preview.
            if (
              request.method === "GET" &&
              request.url === "/clientid.jsonld" &&
              request.headers["user-agent"]?.startsWith("node-fetch/")
            ) {
              response.once("finish", () => {
                if (response.statusCode === 200) cssReads++;
              });
            }
            next();
          });
        },
      },
    ],
  });
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
} catch (error) {
  await stop();
  throw error;
}
