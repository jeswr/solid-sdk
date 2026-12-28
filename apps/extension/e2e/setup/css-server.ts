// AUTHORED-BY Claude Opus 5.6
import { type ChildProcess, execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import { createRequire } from 'node:module';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// This package is `"type": "module"`; Playwright loads this file as ESM, where `__dirname`
// is not defined. Derive it from `import.meta.url`.
const __dirname = path.dirname(fileURLToPath(import.meta.url));

interface Running {
  readonly process: ChildProcess;
  readonly moduleRoot: string;
}
let main: Running | null = null;

const CSS_PORT = 3000;
const CSS_BASE_URL = `http://localhost:${CSS_PORT}`;
export const HTTPS_POD = 'https://pod.test/';

export async function startCSSServer(): Promise<void> {
  main = await launch(CSS_PORT);
}

export async function stopCSSServer(): Promise<void> {
  if (main) stop(main);
  main = null;
}

/** `behind`: the public address and process settings when a TLS terminator is in front. */
async function launch(
  port: number,
  behind?: { readonly baseUrl: string; readonly args: string[]; readonly env: NodeJS.ProcessEnv },
): Promise<Running> {
  const local = `http://localhost:${port}`;
  const seedConfig = path.resolve(__dirname, 'seed.json');
  const cssConfig = path.resolve(__dirname, 'css-config.json');

  // A server left on the port (e.g. by an aborted run) would answer the readiness probe
  // while ours exits with EADDRINUSE, so the suite would silently run against stale state.
  if (await isServerUp(local)) {
    throw new Error(`Port ${port} is already in use; stop the server holding it first.`);
  }

  // Run the CSS entry point directly (not via npx) so SIGTERM reaches the server itself.
  const cssBin = createRequire(import.meta.url).resolve('@solid/community-server/bin/server.js');
  const moduleRoot = isolatedModuleRoot(cssBin);
  const server = spawn(
    process.execPath,
    [
      ...(behind?.args ?? []),
      cssBin,
      '-p',
      String(port),
      ...(behind ? ['-b', behind.baseUrl] : []),
      '-c',
      cssConfig,
      '--seedConfig',
      seedConfig,
      '-m',
      moduleRoot,
      '-l',
      'warn',
    ],
    {
      stdio: 'pipe',
      env: { ...process.env, ...behind?.env },
    },
  );

  server.stderr?.on('data', (data: Buffer) => {
    const msg = data.toString();
    if (msg.includes('Error') || msg.includes('error')) {
      console.error('[CSS]', msg);
    }
  });

  let exitCode: number | null = null;
  server.on('exit', (code) => {
    exitCode = code ?? -1;
  });

  // Wait for the server to be ready
  const running = { process: server, moduleRoot };
  try {
    await waitForServer(local, 30_000, () => exitCode);
  } catch (error) {
    stop(running);
    throw error;
  }
  return running;
}

function stop({ process: server, moduleRoot }: Running): void {
  server.kill('SIGTERM');
  fs.rmSync(moduleRoot, { recursive: true, force: true });
}

/**
 * The same server and accounts at a real https address, for what only happens there: the suite
 * sends nothing to other people from an account kept on this computer. The certificate is made for
 * the run, and only a browser started with `args` finds the address.
 */
export async function startHttpsPod(): Promise<{ args: string[]; stop(): void }> {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'ext-e2e-tls-'));
  const [key, cert] = [path.join(scratch, 'key.pem'), path.join(scratch, 'cert.pem')];
  const { host } = new URL(HTTPS_POD);
  execFileSync(
    'openssl',
    [
      ...'req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -days 2'.split(' '),
      ...['-subj', '/CN=extension-e2e', '-addext', `subjectAltName=DNS:${host}`],
      ...['-keyout', key, '-out', cert],
    ],
    { stdio: 'ignore' },
  );
  const port = await freePort();
  const proxy = https.createServer(
    { key: fs.readFileSync(key), cert: fs.readFileSync(cert) },
    (request, response) => {
      const out = http.request(
        {
          host: 'localhost',
          port,
          method: request.method,
          path: request.url,
          headers: { ...request.headers, 'x-forwarded-proto': 'https', 'x-forwarded-host': host },
        },
        (answer) => {
          response.writeHead(answer.statusCode ?? 502, answer.rawHeaders);
          answer.pipe(response);
        },
      );
      out.on('error', () => response.destroy());
      request.pipe(out);
    },
  );
  await new Promise<void>((resolve) => proxy.listen(0, '127.0.0.1', resolve));
  const { port: tlsPort } = proxy.address() as net.AddressInfo;
  const close = () => {
    proxy.close();
    proxy.closeAllConnections();
    fs.rmSync(scratch, { recursive: true, force: true });
  };
  try {
    const running = await launch(port, {
      baseUrl: HTTPS_POD,
      // The suite's own live harness sends the server's requests for .test names the same way.
      args: ['--require', path.resolve(__dirname, '../../../suite/e2e/live/hosts.cjs')],
      env: { SUITE_LIVE_PORT: String(tlsPort), NODE_EXTRA_CA_CERTS: cert },
    });
    return {
      args: [
        `--host-resolver-rules=MAP ${host}:443 127.0.0.1:${tlsPort}`,
        '--ignore-certificate-errors',
        '--no-proxy-server',
      ],
      stop() {
        stop(running);
        close();
      },
    };
  } catch (error) {
    close();
    throw error;
  }
}

/** A port nothing listens on, asked of the system on the wildcard address `next start` binds. */
export function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once('error', reject);
    probe.listen(0, () => {
      const { port } = probe.address() as net.AddressInfo;
      probe.close(() => resolve(port));
    });
  });
}

/**
 * Components.js scans every `node_modules` above its main module path. In the pnpm workspace
 * that includes the hoisted `node_modules/.pnpm/node_modules`, where other packages' Comunica
 * and CSS versions break config loading, while CSS's own transitive dependencies sit in
 * per-package folders it never visits. Build a temporary root with a flat `node_modules` of
 * CSS's dependency closure (first version found wins, as npm hoisting would) and point
 * Components.js at it.
 */
function isolatedModuleRoot(cssBin: string): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ext-e2e-css-'));
  const modules = path.join(root, 'node_modules');
  fs.mkdirSync(modules);
  fs.writeFileSync(path.join(root, 'package.json'), '{"name":"ext-e2e-css","private":true}\n');
  const linked = new Map<string, string>();
  const queue = [packageDir(fs.realpathSync(cssBin))];
  for (let dir = queue.shift(); dir; dir = queue.shift()) {
    const name = packageName(dir);
    if (linked.has(name)) continue;
    linked.set(name, dir);
    const target = path.join(modules, name);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.symlinkSync(dir, target, 'dir');
    // pnpm keeps a package's dependencies beside it in the same `node_modules` folder.
    const siblings = path.resolve(dir, name.startsWith('@') ? '../..' : '..');
    for (const entry of fs.readdirSync(siblings)) {
      if (entry.startsWith('.')) continue;
      const entries = entry.startsWith('@')
        ? fs.readdirSync(path.join(siblings, entry)).map((scoped) => path.join(entry, scoped))
        : [entry];
      for (const dep of entries) {
        if (!linked.has(dep)) queue.push(fs.realpathSync(path.join(siblings, dep)));
      }
    }
  }
  return root;
}

function packageDir(file: string): string {
  let dir = path.dirname(file);
  while (!fs.existsSync(path.join(dir, 'package.json'))) dir = path.dirname(dir);
  return dir;
}

function packageName(dir: string): string {
  return JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).name;
}

function isServerUp(url: string): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    const req = http.get(url, (res) => {
      res.resume();
      resolve(true);
    });
    req.on('error', () => resolve(false));
    req.setTimeout(1000, () => {
      req.destroy();
      resolve(false);
    });
  });
}

async function waitForServer(
  url: string,
  timeoutMs: number,
  exited: () => number | null,
): Promise<void> {
  const start = Date.now();

  while (Date.now() - start < timeoutMs) {
    const code = exited();
    if (code !== null) throw new Error(`Community Solid Server exited early (code ${code})`);
    if (await isServerUp(url)) return;
    await new Promise((r) => setTimeout(r, 500));
  }

  throw new Error(`Server at ${url} did not start within ${timeoutMs}ms`);
}

export { CSS_BASE_URL, CSS_PORT };
