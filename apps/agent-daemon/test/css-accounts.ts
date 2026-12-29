// biome-ignore-all lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
// AUTHORED-BY Claude Opus 5.6
import { createNodeGuardedFetch } from "@jeswr/guarded-fetch/node";
import { type ChildProcess, fork } from "child_process";
import { once } from "events";
import { readFile, writeFile } from "fs/promises";
import { createServer } from "net";
import { dirname, join } from "path";
import { fileURLToPath } from "url";

export const EMAIL = "owner@example.test";
/** Made-up credentials for a server that exists only while the test runs. */
export const PASSWORD = "correct horse battery staple";

export async function freePort(): Promise<number> {
  const reservation = createServer();
  reservation.listen(0, "127.0.0.1");
  await once(reservation, "listening");
  const { port } = reservation.address() as { port: number };
  await new Promise<void>((resolve) => reservation.close(() => resolve()));
  return port;
}

/** A real Community Solid Server on loopback: accounts, DPoP sign-in and WAC, kept in memory. */
export async function startServer(directory: string, port: number) {
  const css = dirname(fileURLToPath(import.meta.resolve("@solid/community-server/package.json")));
  const configPath = join(directory, "css.json");
  await writeFile(configPath, await readFile(join(css, "config/default.json"), "utf8"));
  const child: ChildProcess = fork(
    fileURLToPath(new URL("./css-process.mjs", import.meta.url)),
    [configPath, String(port)],
    {
      stdio: ["ignore", "ignore", "inherit", "ipc"],
      execArgv: [],
      env: { ...process.env, NODE_ENV: "production" },
    },
  );
  await new Promise<void>((resolve, reject) => {
    child.once("message", () => resolve());
    child.once("exit", () => reject(new Error("CSS fixture startup failed")));
    child.once("error", reject);
  });
  return {
    root: `http://localhost:${port}/`,
    async stop() {
      if (child.exitCode !== null || child.signalCode !== null) return;
      const ended = once(child, "exit");
      child.kill("SIGTERM");
      await ended;
    },
  };
}

/** What a person does on the server's website: register, set a password, create a pod. */
export async function registerPod(root: string, name: string) {
  const io = createNodeGuardedFetch({ allowLoopback: true, maxRedirects: 0 });
  let authorization: string | undefined;
  async function call(url: string, body?: unknown) {
    const response = await io(url, {
      method: body === undefined ? "GET" : "POST",
      headers: {
        accept: "application/json",
        ...(body !== undefined && { "content-type": "application/json" }),
        ...(authorization && { authorization: `CSS-Account-Token ${authorization}` }),
      },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
    if (!response.ok) throw new Error(`Account fixture failed (${response.status})`);
    return JSON.parse(await response.text());
  }
  const page = `${root}.account/`;
  authorization = (await call((await call(page)).controls.account.create, {})).authorization;
  const { controls } = await call(page);
  await call(controls.password.create, { email: EMAIL, password: PASSWORD });
  const { pod, webId } = await call(controls.account.pod, { name });
  return { pod: pod as string, webId: webId as string };
}
