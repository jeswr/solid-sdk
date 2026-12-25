// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.6
import { type ChildProcess, spawn } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from '../fixtures';
import { freePort } from './css-server';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SUITE_DIR = path.resolve(__dirname, '../../../suite');

let suite: ChildProcess | undefined;
let suiteLog = '';

async function reachable(url: string): Promise<boolean> {
  try {
    return (await fetch(url, { signal: AbortSignal.timeout(2000) })).ok;
  } catch {
    return false;
  }
}

/**
 * Serves the suite's production build for one spec file, from before its first test until after its
 * last, at a port that is free right now: spec files run side by side.
 */
export function suiteServer(started: (origin: string) => void): void {
  test.beforeAll(async () => {
    if (!fs.existsSync(path.join(SUITE_DIR, '.next/BUILD_ID'))) {
      throw new Error(
        'The suite has no production build. Run `pnpm --filter @jeswr/app-suite build` first.',
      );
    }
    const port = await freePort();
    const SUITE = `http://localhost:${port}`;
    // Run Next's entry point directly (not through pnpm) so SIGTERM reaches the server itself.
    const next = createRequire(path.join(SUITE_DIR, 'package.json')).resolve('next/dist/bin/next');
    const child = spawn(process.execPath, [next, 'start', '-p', String(port)], {
      cwd: SUITE_DIR,
      env: { ...process.env, NODE_ENV: 'production' },
      stdio: 'pipe',
    });
    suite = child;
    for (const stream of [child.stdout, child.stderr]) {
      stream?.on('data', (chunk: Buffer) => {
        suiteLog += chunk.toString();
      });
    }
    const deadline = Date.now() + 60_000;
    while (!(await reachable(`${SUITE}/signin`))) {
      if (child.exitCode !== null || Date.now() > deadline) {
        throw new Error(`The suite did not start on ${SUITE}:\n${suiteLog}`);
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    started(SUITE);
  });

  test.afterAll(async () => {
    const child = suite;
    suite = undefined;
    if (!child || child.exitCode !== null) return;
    const exited = new Promise((resolve) => child.once('exit', resolve));
    child.kill('SIGTERM');
    await exited;
  });
}
