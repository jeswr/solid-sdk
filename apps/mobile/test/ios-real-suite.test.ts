// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { EventEmitter } from "node:events";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { addCsp } from "../../suite/scripts/csp-hashes.mjs";
import { checkShareChunks, realSuiteScript } from "../e2e/ios-real-probes.mjs";
import { checkIOSRealSuite, launchCSS, runIOSRealSuite } from "../e2e/ios-real-suite.mjs";
import { CLIENT_ID, ORIGIN, PRIVATE_BODY } from "../e2e/real-suite-checks.ts";

const seed = {
  account: {
    webId: `${ORIGIN}/a/profile/card#me`,
    email: "secret@example.com",
    password: "private-password",
  },
  resource: `${ORIGIN}/a/private.txt`,
  anonymousStatus: 401,
  pdf: {
    resource: `${ORIGIN}/a/mob07-preview.pdf`,
    size: 655,
    sha256: "d".repeat(64),
    anonymousStatus: 403,
  },
};
const server = { clientDocumentReads: 1, schemeCallback: true, privateRead: true, pdfRead: true };
const phase = (page: string) => ({
  page,
  done: true,
  origin: "capacitor://localhost",
  platform: {
    secureContext: true,
    indexedDb: true,
    webCrypto: true,
    webLocks: true,
  },
  policy: true,
  violations: [],
  updateScreen: false,
});
function passing() {
  return {
    offline: { ...phase("offline"), entry: "/signin", form: true, reachable: false },
    online: {
      ...phase("online"),
      entry: "/signin",
      form: true,
      reachable: true,
      signedIn: true,
      body: PRIVATE_BODY,
      restoredBody: PRIVATE_BODY,
      path: `/drive/p/${Buffer.from(seed.resource).toString("base64url")}`,
      sameDocument: true,
      folder: "/drive/my",
      pdf: {
        viewer: "QLPreviewController",
        size: 655,
        sha256: seed.pdf.sha256,
        openPdf: true,
        sameDocument: true,
        frames: 0,
        violations: [],
      },
    },
    share: {
      ...phase("share"),
      sourcesRefused: 3,
      observed: {
        path: "/share",
        heading: "Save to Suite",
        sessionReady: true,
        items: ["_.._probe.html\napplication/octet-stream · 524292 bytes"],
      },
      chunks: true,
      discarded: true,
      pending: 0,
      staleRefused: true,
    },
    empty: { ...phase("empty"), home: true, pending: 0 },
    browser: { passwordSubmitted: true, consentSubmitted: true },
  };
}

describe("real export evidence", () => {
  test("requires fresh server and UI observations for every stage", () => {
    expect(checkIOSRealSuite(passing(), seed, server)).toEqual([]);
    for (const name of Object.keys(server)) {
      expect(checkIOSRealSuite(passing(), seed, { ...server, [name]: false })).not.toEqual([]);
    }
    for (const section of Object.keys(passing())) {
      expect(checkIOSRealSuite({ ...passing(), [section]: undefined }, seed, server)).not.toEqual(
        [],
      );
    }
    for (const [key, value] of Object.entries(passing())) {
      for (const name of Object.keys(value)) {
        expect(
          checkIOSRealSuite({ ...passing(), [key]: { ...value, [name]: undefined } }, seed, server),
          `${key}.${name}`,
        ).not.toEqual([]);
      }
    }
    expect(checkIOSRealSuite(passing(), { ...seed, anonymousStatus: 200 }, server)).not.toEqual([]);
    for (const change of [
      { body: PRIVATE_BODY.trim() },
      { restoredBody: "other" },
      { sameDocument: false },
      { origin: "https://localhost" },
      { path: "/drive/p/wrong" },
      { violations: ["frame-src"] },
    ])
      expect(
        checkIOSRealSuite(
          { ...passing(), online: { ...passing().online, ...change } },
          seed,
          server,
        ),
      ).not.toEqual([]);
  });

  test("the real recorder script parses and does not contain CSS credentials or the expected private text", () => {
    const script = realSuiteScript(seed);
    expect(() => new Function(script)).not.toThrow();
    expect(script).not.toContain(seed.account.email);
    expect(script).not.toContain(seed.account.password);
    expect(script).not.toContain("Exact bytes");
    expect(script).not.toContain("addCsp");
  });
});

describe("staged iOS file reads", () => {
  const limit = 512 * 1024;
  const id = "11111111-1111-1111-1111-111111111111";
  const bytes = `${"a".repeat(limit)}tail`;
  function reader(allow = "", cap = limit, content = bytes) {
    return async ({
      batchId,
      index,
      offset,
      length,
    }: {
      batchId: string;
      index: number;
      offset: number;
      length: number;
    }) => {
      const invalid = offset < 0 || !Number.isInteger(offset) || offset > 100 * 1024 * 1024;
      const notFound = batchId !== id || index !== 0 || length < 0;
      if ((invalid || notFound) && allow !== "all") {
        if (allow === "error") throw new Error("lost transport");
        throw Object.assign(new Error(), { code: invalid ? "INVALID_ARGUMENT" : "NOT_FOUND" });
      }
      const data = content.slice(offset, offset + Math.min(length, cap));
      return { data: btoa(data), eof: offset + data.length >= content.length };
    };
  }
  test("requires the exact cap, bytes, EOF, traversal and bounds rejections", async () => {
    const read = vi.fn(reader());
    await expect(checkShareChunks(read, id)).resolves.toBe(true);
    expect(read.mock.calls.length).toBeGreaterThanOrEqual(10);
    for (const bad of [
      reader("all"),
      reader("error"),
      reader("", limit + 1),
      reader("", limit, `${bytes.slice(0, -1)}X`),
    ])
      await expect(checkShareChunks(bad, id)).resolves.toBe(false);
  });
});

describe("iOS simulator driver", () => {
  let root: string;
  const destination = "platform=iOS Simulator,id=11111111-1111-1111-1111-111111111111";
  const udid = "22222222-2222-2222-2222-222222222222";
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "ios-real-test-"));
    await mkdir(join(root, "ios/App/App"), { recursive: true });
    await writeFile(join(root, "ios/App/App/Info.plist"), "original");
    await mkdir(join(root, "www-bundled"));
    await writeFile(join(root, "www-bundled/index.html"), "prior bundle");
  });
  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });
  async function exportSuite(predecessorOrigins: string[] = []) {
    const dir = join(root, "export");
    const directories = ["", "signin", "home", "drive/my", "drive/p/__", "share"];
    const routes = [];
    for (const directory of directories) {
      await mkdir(join(dir, directory), { recursive: true });
      await writeFile(
        join(dir, directory, "index.html"),
        addCsp("<html><head></head><body>app</body></html>"),
      );
      routes.push({
        directory,
        files: ["index.html"],
        segments: directory
          .split("/")
          .filter(Boolean)
          .map((value) => (value === "__" ? { type: "param" } : { type: "static", value })),
      });
    }
    await writeFile(join(dir, "404.html"), "404");
    await writeFile(
      join(dir, "route-manifest.json"),
      JSON.stringify({ version: 1, routes, assets: [] }),
    );
    await writeFile(
      join(dir, "build-info.json"),
      JSON.stringify({
        target: "native",
        appBaseUrl: "capacitor://localhost",
        publicSuiteUrl: ORIGIN,
        clientIdUrl: CLIENT_ID,
        predecessorOrigins,
      }),
    );
  }
  async function scenario(fail = "") {
    const close = vi.fn();
    const startServer = vi.fn(async () => {
      if (fail === "css") throw new Error(seed.account.password);
      return { seed, close, evidence: async () => server };
    });
    const sync = vi.fn(async (env: NodeJS.ProcessEnv) => {
      expect(env).toMatchObject({ SUITE_MODE: "bundled", MOBILE_DEBUG: "1" });
      expect(env.SUITE_URL).toBeUndefined();
      await writeFile(join(root, "ios/App/App/Info.plist"), "changed");
      await writeFile(join(root, "www-bundled/index.html"), "changed");
      if (fail === "sync") throw new Error(seed.account.email);
      await cp(join(root, "export"), join(root, "ios/App/App/public"), { recursive: true });
      if (fail === "staged")
        await writeFile(
          join(root, "ios/App/App/public/drive/p/__/index.html"),
          "<html>no policy</html>",
        );
      await writeFile(
        join(root, "ios/App/App/capacitor.config.json"),
        JSON.stringify({
          server: {
            iosScheme: "capacitor",
            hostname: "localhost",
            ...(fail === "remote" ? { url: ORIGIN } : {}),
          },
        }),
      );
    });
    const run = vi.fn(async (binary: string, args: string[]) => {
      if (args.includes("list"))
        return {
          stdout: JSON.stringify({
            devices: {
              "com.apple.CoreSimulator.SimRuntime.iOS-26-0": [
                {
                  udid: destination.split("=")[2],
                  deviceTypeIdentifier: "com.apple.CoreSimulator.SimDeviceType.iPhone-16",
                  isAvailable: true,
                },
              ],
            },
          }),
        };
      if (args.includes("create")) return { stdout: udid };
      if (fail === "boot" && args.includes("bootstatus")) throw new Error("boot failed");
      if (binary === "xcodebuild") {
        expect(args).toContain(`platform=iOS Simulator,id=${udid}`);
        expect(args).toContain("CODE_SIGN_IDENTITY=-");
        if (fail === "xcode") throw new Error(seed.account.password);
      }
      if (args.includes("attachments")) {
        const output = args[args.indexOf("--output-path") + 1] as string;
        await mkdir(output, { recursive: true });
        const data = passing();
        Object.assign(data.online.platform, { extra: seed.account.password });
        if (fail === "csp")
          Object.assign(data.online.pdf, { violations: ["frame-src", seed.account.email] });
        if (fail !== "missing")
          await writeFile(join(output, "ios-real.json"), JSON.stringify(data));
      }
      return { stdout: "", stderr: "" };
    });
    const report = await runIOSRealSuite({
      mobile: root,
      exportDir: join(root, "export"),
      artifacts: join(root, "out"),
      destination: fail === "device" ? `platform=iOS,id=${udid}` : destination,
      startServer,
      sync,
      run,
    });
    expect(await readFile(join(root, "ios/App/App/Info.plist"), "utf8")).toBe("original");
    expect(await readFile(join(root, "www-bundled/index.html"), "utf8")).toBe("prior bundle");
    const disk = await readFile(join(root, "out/report-ios-real-suite.json"), "utf8");
    expect(JSON.parse(disk)).toEqual(report);
    for (const secret of [
      seed.account.email,
      seed.account.password,
      seed.account.webId,
      "Exact bytes",
    ])
      expect(disk).not.toContain(secret);
    return { report, sync, startServer, close, run };
  }
  test("missing export or predecessor plan fails before sync or server startup", async () => {
    for (const plan of [null, ["https://previous.example"]]) {
      if (plan) await exportSuite(plan);
      const { report, sync, startServer, run } = await scenario();
      expect(report.status).toBe("failed");
      expect(sync).not.toHaveBeenCalled();
      expect(startServer).not.toHaveBeenCalled();
      expect(run).not.toHaveBeenCalled();
    }
  });
  test.each([
    ["device", "check simulator destination"],
    ["css", "start and seed loopback CSS"],
    ["sync", "sync bundled iOS shell"],
    ["remote", "sync bundled iOS shell"],
    ["staged", "sync bundled iOS shell"],
    ["boot", "create disposable iPhone simulator"],
    ["xcode", "real suite XCUITest"],
    ["missing", "export real suite evidence"],
    ["csp", "validate runtime evidence"],
    ["", "complete"],
  ])("restores the shell at %s (%s)", async (fail, stage) => {
    await exportSuite();
    const { report, close, run, startServer } = await scenario(fail);
    expect(report.status).toBe(fail ? "failed" : "passed");
    expect(report.stage).toBe(stage);
    if (fail === "csp")
      expect(report).toMatchObject({ violations: { pdf: ["frame-src", "other"] } });
    if (startServer.mock.calls.length && fail !== "css") expect(close).toHaveBeenCalledOnce();
    const commands = run.mock.calls.map(([bin, args]) => [bin, ...args].join(" "));
    if (commands.some((c) => c.includes("simctl create")))
      expect(commands).toContain(`xcrun simctl delete ${udid}`);
    if (["css", "sync", "remote", "staged", "boot", "device"].includes(fail))
      expect(commands.some((c) => c.includes("xcodebuild"))).toBe(false);
    else {
      expect(commands).toContainEqual(expect.stringContaining("xcodebuild test"));
      expect(commands).toContainEqual(
        expect.stringContaining(`simctl keychain ${udid} add-root-cert`),
      );
    }
  });
});

describe("CSS child lifecycle", () => {
  function simulate() {
    const signal = vi.fn();
    const child = Object.assign(new EventEmitter(), {
      signalCode: null,
      exitCode: null,
      kill: vi.fn(() => child.emit("exit")),
      send: vi.fn(() => child.emit("message", { kind: "evidence", evidence: server })),
    });
    const spawn = vi.fn(() => child);
    const launch = launchCSS(
      "/tmp/run",
      signal,
      spawn as unknown as typeof import("node:child_process").fork,
    );
    return { launch, child, signal, spawn };
  }
  test("rejects failed startup before sending credentials and closes the child", async () => {
    const { launch, child, signal } = simulate();
    child.emit("message", { kind: "progress", phase: "seed" });
    child.emit("message", { kind: "failed" });
    await expect(launch).rejects.toThrow("CSS child unavailable");
    expect(child.kill).toHaveBeenCalledWith("SIGTERM");
    expect(signal).not.toHaveBeenCalled();
  });
  test("requires ready IPC and reports an unexpected exit after startup", async () => {
    const { launch, child, signal, spawn } = simulate();
    child.emit("message", { kind: "ready", seed });
    const css = await launch;
    expect(spawn).toHaveBeenCalledWith(
      expect.any(URL),
      ["/tmp/run"],
      expect.objectContaining({
        env: expect.objectContaining({ NODE_EXTRA_CA_CERTS: "/tmp/run/root.crt" }),
        stdio: ["ignore", "ignore", "ignore", "ipc"],
      }),
    );
    expect(css.seed).toBe(seed);
    await expect(css.evidence()).resolves.toBe(server);
    child.emit("exit");
    expect(signal).toHaveBeenCalledOnce();
  });
});

test("the document-start script records real policy events across the cold Drive and offline sign-in pages", async () => {
  const store = new Map<string, string>();
  const policy =
    "frame-src 'none'; object-src 'none'; script-src 'none'; worker-src 'none'; style-src 'none'";
  let violation: (event: { effectiveDirective: string }) => void = () => {
    throw new Error("No document-start listener");
  };
  let output = "";
  const location = {
    protocol: "capacitor:",
    host: "localhost",
    pathname: "/signin/",
    assign: vi.fn(),
  };
  const document = {
    readyState: "complete",
    addEventListener(name: string, callback: typeof violation) {
      expect(name).toBe("securitypolicyviolation");
      violation = callback;
    },
    querySelector(selector: string) {
      if (selector.startsWith("meta")) return { content: policy };
      if (selector.startsWith("form")) return {};
      return null;
    },
    querySelectorAll: () => [],
    createElement: () => ({ setAttribute: vi.fn(), scrollIntoView: vi.fn() }),
    body: {
      append: (area: { value: string }) => {
        output = area.value;
      },
    },
  };
  const fetch = vi.fn(async () => {
    throw new TypeError("blocked");
  });
  const page = () =>
    runInNewContext(`(${realSuiteScript(seed)})("offline",0)`, {
      window: { isSecureContext: true, crypto: { subtle: {} }, indexedDB: { open: vi.fn() } },
      navigator: { locks: { request: vi.fn() } },
      document,
      location,
      fetch,
      sessionStorage: {
        getItem: (k: string) => store.get(k),
        setItem: (k: string, v: string) => store.set(k, v),
      },
    });
  const visit = page();
  violation({ effectiveDirective: "frame-src" });
  await visit;
  expect(fetch).toHaveBeenCalledWith(
    CLIENT_ID,
    expect.objectContaining({ cache: "no-store", credentials: "omit" }),
  );
  const data = JSON.parse(output);
  expect(data).toEqual({ ...passing().offline, violations: ["frame-src"] });
  expect(checkIOSRealSuite({ ...passing(), offline: data }, seed, server)).toEqual([
    "Missing policy or runtime CSP violation: offline",
  ]);
});

test("the injected script waits for Home when the signed-in app opens with nothing shared", async () => {
  const location = { protocol: "capacitor:", host: "localhost", pathname: "/", assign: vi.fn() };
  let greeting = "";
  let output = "";
  const run = runInNewContext(`(${realSuiteScript(seed)})("empty",0)`, {
    location,
    setTimeout: (callback: () => void) => {
      // The entry moves on by itself, and Home greets the account once its session is ready.
      if (location.pathname === "/") location.pathname = "/home/";
      else greeting = "Good evening, Mobile";
      setTimeout(callback, 0);
    },
    window: {
      isSecureContext: true,
      crypto: { subtle: {} },
      indexedDB: { open: vi.fn() },
      Capacitor: { nativePromise: async () => ({ batches: [] }) },
    },
    navigator: { locks: { request: vi.fn() } },
    document: {
      readyState: "complete",
      addEventListener: vi.fn(),
      querySelector: (selector: string) =>
        selector.startsWith("meta")
          ? {
              content:
                "frame-src 'none'; object-src 'none'; script-src 'none'; worker-src 'none'; style-src 'none'",
            }
          : selector === ".hm-header h1"
            ? { textContent: greeting }
            : null,
      querySelectorAll: () => [],
      createElement: () => ({ setAttribute: vi.fn(), scrollIntoView: vi.fn() }),
      body: {
        append: (area: { value: string }) => {
          output = area.value;
        },
      },
    },
    sessionStorage: { getItem: () => null, setItem: vi.fn() },
  });
  await run;
  expect(JSON.parse(output)).toEqual(passing().empty);
});

test("the injected script follows the Drive link, restores the same preview and clicks Open PDF", async () => {
  const route = passing().online.path;
  const pdf = `/drive/p/${Buffer.from(seed.pdf.resource).toString("base64url")}`;
  const store = new Map<string, string>();
  const location = { protocol: "capacitor:", host: "localhost", pathname: route, assign: vi.fn() };
  const window = { isSecureContext: true, crypto: { subtle: {} }, indexedDB: { open: vi.fn() } };
  const back = vi.fn(() => {
    location.pathname = route;
  });
  const link = vi.fn(() => {
    location.pathname = "/drive/my/";
  });
  const click = vi.fn(() => {
    Reflect.set(window, "__suiteQuickLook", {
      viewer: "QLPreviewController",
      sha256: seed.pdf.sha256,
      size: seed.pdf.size,
    });
  });
  const buttons = (selector: string) =>
    selector === "button"
      ? [{ textContent: "Open PDF", matches: () => false, getClientRects: () => [{}], click }]
      : [];
  let output = "";
  const document = {
    readyState: "complete",
    addEventListener: vi.fn(),
    querySelector(selector: string) {
      if (selector.startsWith("meta"))
        return {
          content:
            "frame-src 'none'; object-src 'none'; worker-src 'none'; style-src 'none'; script-src 'none'",
        };
      if (selector === ".drv-preview-text" && location.pathname === route)
        return { textContent: PRIVATE_BODY };
      if (selector === "a.drv-back") return { click: link };
      if (selector === "[data-drive-listing]" && location.pathname === "/drive/my/") return {};
      if (selector === "[data-drive-preview] .drv-state" && location.pathname === pdf)
        return {
          querySelector: () => ({ textContent: "mob07-preview.pdf" }),
          querySelectorAll: buttons,
        };
      return null;
    },
    querySelectorAll: buttons,
    createElement: () => ({ setAttribute: vi.fn(), scrollIntoView: vi.fn() }),
    body: {
      append: (area: { value: string }) => {
        output = area.value;
      },
    },
  };
  const visit = () =>
    runInNewContext(`(${realSuiteScript(seed)})("online",0)`, {
      location,
      window,
      history: { back },
      document,
      navigator: { locks: { request: vi.fn() } },
      sessionStorage: {
        getItem: (k: string) => store.get(k),
        setItem: (k: string, v: string) => store.set(k, v),
      },
    });
  await visit();
  expect(link).toHaveBeenCalledOnce();
  expect(back).toHaveBeenCalledOnce();
  expect(location.assign).toHaveBeenCalledWith(`capacitor://localhost${pdf}/`);
  location.pathname = pdf;
  await visit();
  expect(click).toHaveBeenCalledOnce();
  expect(JSON.parse(output)).toMatchObject({
    path: route,
    folder: "/drive/my",
    body: PRIVATE_BODY,
    restoredBody: PRIVATE_BODY,
    sameDocument: true,
    pdf: passing().online.pdf,
  });
});

test("native test hooks are confined to the opt-in Debug simulator build", async () => {
  const read = (path: string) => readFile(new URL(`../ios/App/${path}`, import.meta.url), "utf8");
  const guard = "#if DEBUG && targetEnvironment(simulator) && SUITE_REAL_E2E";
  const controller = await read("App/RealSuiteController.swift");
  expect(controller.split("\n").at(1)).toBe(guard);
  expect(controller.trim().endsWith("#endif")).toBe(true);
  expect(controller).toContain("super.capacitorDidLoad()");
  expect(controller).toContain("injectionTime: .atDocumentStart, forMainFrameOnly: true");
  expect(controller).toContain("viewer.currentPreviewItem?.previewItemURL");
  const scene = await read("App/SceneDelegate.swift");
  expect(scene.split(guard)[1]?.split("#else")[0]).toContain("RealSuiteController.install");
  const production = scene.split("#else")[1]?.split("#endif")[0];
  expect(production).toContain("let controller = MainViewController()");
  expect(production).toContain("window?.rootViewController = controller");
  expect(await read("App.xcodeproj/project.pbxproj")).not.toContain("SUITE_REAL_E2E");
});
