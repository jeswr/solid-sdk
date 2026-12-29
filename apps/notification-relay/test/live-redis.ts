// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.5
import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { connect, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { RedisCommands } from "../src/redis-store.js";

/** True when a `redis-server` binary is on PATH; the live suite is skipped otherwise. */
export const hasRedisServer = spawnSync("redis-server", ["--version"]).status === 0;

type Reply = string | number | null | Error | Reply[];

/** Reads one RESP2 reply at `offset`, or returns undefined until the buffer holds all of it. */
function parse(buffer: Buffer, offset: number): { reply: Reply; end: number } | undefined {
  const lineEnd = buffer.indexOf("\r\n", offset);
  if (lineEnd < 0) return undefined;
  const line = buffer.toString("utf8", offset + 1, lineEnd);
  const next = lineEnd + 2;
  switch (String.fromCharCode(buffer[offset] as number)) {
    case "+":
      return { reply: line, end: next };
    case "-":
      return { reply: new Error(line), end: next };
    case ":":
      return { reply: Number(line), end: next };
    case "$": {
      const length = Number(line);
      if (length < 0) return { reply: null, end: next };
      if (buffer.length < next + length + 2) return undefined;
      return { reply: buffer.toString("utf8", next, next + length), end: next + length + 2 };
    }
    default: {
      const items: Reply[] = [];
      let at = next;
      for (let i = 0; i < Number(line); i++) {
        const item = parse(buffer, at);
        if (!item) return undefined;
        items.push(item.reply);
        at = item.end;
      }
      return { reply: items, end: at };
    }
  }
}

/** Test-only RESP2 connection over a Unix socket: just enough to drive the store's commands. */
function client(path: string): Promise<RedisCommands & { socket: Socket }> {
  return new Promise((resolve, reject) => {
    const socket = connect(path);
    const waiting: { resolve(reply: unknown): void; reject(error: Error): void }[] = [];
    let buffer: Buffer = Buffer.alloc(0);
    socket.on("data", (chunk: Buffer) => {
      buffer = Buffer.concat([buffer, chunk]);
      for (let parsed = parse(buffer, 0); parsed; parsed = parse(buffer, 0)) {
        buffer = buffer.subarray(parsed.end);
        const next = waiting.shift();
        if (parsed.reply instanceof Error) next?.reject(parsed.reply);
        else next?.resolve(parsed.reply);
      }
    });
    socket.once("error", reject);
    socket.once("connect", () =>
      resolve({
        socket,
        send(command) {
          return new Promise((done, fail) => {
            waiting.push({ resolve: done, reject: fail });
            socket.write(
              `*${command.length}\r\n${command
                .map((part) => `$${Buffer.byteLength(part)}\r\n${part}\r\n`)
                .join("")}`,
            );
          });
        },
      }),
    );
  });
}

/** Starts a throwaway Redis on a Unix socket (no TCP port, no persistence). */
export async function startRedis() {
  const directory = mkdtempSync(join(tmpdir(), "relay-redis-"));
  const path = join(directory, "redis.sock");
  const server: ChildProcess = spawn(
    "redis-server",
    ["--port", "0", "--unixsocket", path, "--save", "", "--appendonly", "no", "--dir", directory],
    { stdio: "ignore" },
  );
  const sockets: Socket[] = [];
  for (let waited = 0; !existsSync(path); waited += 20) {
    if (waited > 5_000 || server.exitCode !== null) throw new Error("redis-server did not start");
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  return {
    /** The server's Unix socket, for clients the suite does not build itself. */
    path,
    /** A new connection: each relay process holds its own. */
    async connect(): Promise<RedisCommands> {
      const connection = await client(path);
      sockets.push(connection.socket);
      return connection;
    },
    async close() {
      for (const socket of sockets) socket.destroy();
      const exited = new Promise((resolve) => server.once("exit", resolve));
      server.kill();
      await exited;
      rmSync(directory, { recursive: true, force: true });
    },
  };
}
