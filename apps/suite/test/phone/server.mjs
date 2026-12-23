// AUTHORED-BY Claude Opus 5.6
// The Community Solid Server the phone signs in to: one fresh account with a pod, over TLS on
// 127.0.0.1:8443, shared with the Android emulator run (apps/mobile/e2e/real-suite-server.mjs).
import { execFile, fork } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const child = fileURLToPath(new URL("../../../mobile/e2e/real-suite-server.mjs", import.meta.url));

/** Starts the server and resolves with its seeded account and a `stop`. */
export async function startPod() {
  const tlsDir = await mkdtemp(join(tmpdir(), "phone-"));
  const certificate = join(tlsDir, "localhost.crt");
  const clean = () => rm(tlsDir, { recursive: true, force: true });
  try {
    // biome-ignore format: one option and its value per pair.
    await promisify(execFile)("openssl", [
      "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2", "-subj", "/CN=localhost",
      "-addext", "subjectAltName=DNS:localhost,IP:127.0.0.1",
      "-keyout", join(tlsDir, "localhost.key"), "-out", certificate,
    ]);
    const server = fork(child, [tlsDir], {
      env: { ...process.env, NODE_EXTRA_CA_CERTS: certificate },
      stdio: ["ignore", "ignore", "inherit", "ipc"],
    });
    let phase = "start";
    const seed = await new Promise((resolve, reject) => {
      const failed = () => reject(new Error(`The Solid server stopped during: ${phase}`));
      server.once("exit", failed);
      server.on("message", (message) => {
        if (message.kind === "progress") phase = message.phase;
        if (message.kind === "failed") failed();
        if (message.kind === "ready") resolve(message.seed);
      });
    });
    const stop = async () => {
      const exited = new Promise((resolve) => server.once("exit", resolve));
      server.kill("SIGTERM");
      await exited;
      await clean();
    };
    return { ...seed, stop };
  } catch (error) {
    await clean();
    throw error;
  }
}
