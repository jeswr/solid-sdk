// AUTHORED-BY Claude Opus 5.5
import { readFileSync } from "node:fs";
import { createContext, runInContext } from "node:vm";
import { describe, expect, test } from "vitest";
import { addCsp } from "../../suite/scripts/csp-hashes.mjs";
import {
  checkBundledCsp,
  checkChunkTraversal,
  checkClientNavigation,
  checkHostileProbes,
  checkNoViolations,
  checkOfflineStart,
  checkPlatformFeatures,
  checkRefusedShares,
  checkStagedShare,
  cspViolationSource,
  HOSTILE_FILE_NAMES,
  hostileFiles,
  NOT_FOUND_PATHS,
  nativeFileUrl,
  nativeShareName,
  type ProbeConfig,
  type ProbeResult,
  probeExpression,
  SHARE_OUTCOME_TAG,
  shareOutcomes,
} from "../e2e/bundled-checks.ts";
import { refusedStreamIntent, senderIntent } from "../e2e/real-suite-checks.ts";

const files = Object.fromEntries(
  HOSTILE_FILE_NAMES.map((name) => [
    name,
    nativeFileUrl("android", `/data/user/0/x/cache/mob07b/${name}`),
  ]),
) as ProbeConfig["files"];
const config: ProbeConfig = {
  files,
  staged: nativeFileUrl("android", "/data/user/0/x/cache/share/b/item-0"),
  content: "https://localhost/_capacitor_content_/x.fileprovider/pdf_preview/h.html",
  notFound: NOT_FOUND_PATHS,
  html: ["/tasks/l/work.2026/"],
  observeMs: 5,
  navigate: true,
};

/** What a correct bundled origin reports: only the media control loads; everything else is refused. */
function passing(): ProbeResult {
  return {
    documentId: "d",
    href: "https://localhost/share/",
    platform: { secureContext: true, webCrypto: true, webLocks: true, indexedDb: true },
    csp: "frame-src 'none'",
    control: { image: "load", fetch: 200 },
    fetches: {
      "hostile.html": 403,
      "hostile.svg": 403,
      "hostile.js": 403,
      "hostile.css": 403,
      staged: 403,
      content: 403,
    },
    frames: {
      html: { href: null, title: null, hostile: false },
      svg: { href: "about:blank", title: "", hostile: false },
      staged: { href: null, title: null, hostile: false },
      content: { href: null, title: null, hostile: false },
    },
    code: { script: "error", module: "error", worker: "threw", stylesheet: "error", css: "error" },
    applied: { style: "", css: "" },
    ran: [],
    routes: {
      notFound: NOT_FOUND_PATHS.map((path) => ({ path, status: 404 })),
      html: [{ path: "/tasks/l/work.2026/", status: 200, type: "text/html; charset=utf-8" }],
    },
    navigation: { html: true, svg: true, staged: true, content: true, settled: true },
    violations: ["frame-src native-file"],
  };
}

describe("hostile local-file verdicts (MOB-07b)", () => {
  test("a refusing origin passes", () => {
    expect(checkHostileProbes(passing(), config)).toEqual([]);
  });
  test.each<[string, (result: ProbeResult) => void, RegExp]>([
    ["control image fails", (r) => (r.control.image = "error"), /vacuous/],
    ["control fetch fails", (r) => (r.control.fetch = 403), /vacuous/],
    ["a marker ran", (r) => r.ran.push("svg"), /ran: svg/],
    [
      "html is served to fetch",
      (r) => (r.fetches["hostile.html"] = 200),
      /hostile\.html was served/,
    ],
    ["staged fetch evidence missing", (r) => delete r.fetches.staged, /fetch evidence for staged/],
    ["css is served to fetch", (r) => (r.fetches["hostile.css"] = 200), /hostile\.css was served/],
    ["content URI is served to fetch", (r) => (r.fetches.content = 200), /content was served/],
    [
      "content URI loads as a frame",
      (r) => (r.frames.content = { href: null, title: "mob07b-hostile", hostile: false }),
      /content loaded/,
    ],
    [
      "content navigation evidence missing",
      (r) => delete r.navigation.content,
      /navigation to hostile content/,
    ],
    [
      "the document changed after the navigations",
      (r) => (r.navigation.settled = false),
      /changed after the hostile navigations settled/,
    ],
    [
      "frame loaded by title",
      (r) => (r.frames.svg = { href: null, title: "mob07b-hostile", hostile: false }),
      /svg loaded/,
    ],
    [
      "frame holds the hostile markup",
      (r) => (r.frames.staged = { href: files["hostile.html"], title: null, hostile: true }),
      /staged loaded/,
    ],
    ["frame evidence missing", (r) => delete r.frames.html, /frame evidence for html/],
    ["script loaded", (r) => (r.code.script = "load"), /as script/],
    ["module loaded", (r) => (r.code.module = "load"), /as module/],
    ["worker loaded", (r) => (r.code.worker = "load"), /as worker/],
    ["stylesheet loaded", (r) => (r.code.stylesheet = "load"), /as stylesheet/],
    ["css loaded", (r) => (r.code.css = "load"), /as css/],
    ["style applied", (r) => (r.applied.style = "ran"), /applied as a stylesheet/],
    [
      "traversal served",
      (r) => ((r.routes.notFound[0] as { status: number }).status = 200),
      /not refused with 404/,
    ],
    [
      "dotted route not HTML",
      (r) => ((r.routes.html[0] as { type: string }).type = "application/octet-stream"),
      /served as HTML/,
    ],
    [
      "navigation survived evidence missing",
      (r) => delete r.navigation.staged,
      /navigation to hostile staged/,
    ],
  ])("fails when %s", (_label, change, message) => {
    const result = passing();
    change(result);
    expect(checkHostileProbes(result, config).join("\n")).toMatch(message);
  });
  test("missing results and missing code evidence fail", () => {
    expect(checkHostileProbes(undefined, config)).toEqual(["Missing hostile-file probe result"]);
    const result = passing() as unknown as Record<string, unknown>;
    delete result.code;
    delete result.ran;
    delete result.applied;
    expect(checkHostileProbes(result, config).length).toBeGreaterThanOrEqual(7);
  });
  test("without a staged item or navigation, those checks are not required", () => {
    const result = passing();
    delete result.fetches.staged;
    delete result.frames.staged;
    delete result.fetches.content;
    delete result.frames.content;
    result.navigation = {};
    expect(
      checkHostileProbes(result, {
        ...config,
        staged: undefined,
        content: undefined,
        navigate: false,
      }),
    ).toEqual([]);
  });
});

describe("staged hostile files", () => {
  test("cover html, svg, a script/style polyglot, css and a PNG control", () => {
    const staged = hostileFiles();
    expect(staged.map((file) => file.name)).toEqual([...HOSTILE_FILE_NAMES]);
    const text = (name: string) =>
      new TextDecoder().decode(staged.find((file) => file.name === name)?.body);
    expect(text("hostile.html")).toContain("mob07b:html");
    expect(text("hostile.svg")).toContain("mob07b:svg");
    expect(text("hostile.js")).toContain(":root { --mob07b-style: ran }");
    // The polyglot is still valid JavaScript.
    expect(() => new Function(text("hostile.js"))).not.toThrow();
    const png = staged.find((file) => file.name === "control.png")?.body;
    expect([...(png ?? []).slice(0, 4)]).toEqual([0x89, 0x50, 0x4e, 0x47]);
  });
  test("device-file URLs are built only from normalised absolute paths", () => {
    expect(nativeFileUrl("android", "/data/user/0/org.jeswr.suite/cache/a b.html")).toBe(
      "https://localhost/_capacitor_file_/data/user/0/org.jeswr.suite/cache/a%20b.html",
    );
    expect(nativeFileUrl("ios", "/private/var/x.svg")).toBe(
      "capacitor://localhost/_capacitor_file_/private/var/x.svg",
    );
    for (const bad of ["relative", "/a/../b", "/a/./b", "/a\\b", "/a?b", "/a#b", "/a%2Fb", "/a\0b"])
      expect(() => nativeFileUrl("android", bad)).toThrow();
  });
});

/** A minimal page in which every hostile load is refused and only the media control loads. */
function refusingPage(overrides: { scriptLoads?: boolean } = {}) {
  const listeners = new Map<string, ((event: unknown) => void)[]>();
  class Element {
    listeners = new Map<string, (() => void)[]>();
    tag: string;
    type = "";
    rel = "";
    href = "";
    srcValue = "";
    constructor(tag: string) {
      this.tag = tag;
    }
    addEventListener(type: string, listener: () => void) {
      this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
    }
    fire(type: string) {
      setTimeout(() => {
        for (const listener of this.listeners.get(type) ?? []) listener();
      }, 0);
    }
    set src(value: string) {
      this.srcValue = value;
      if (this.tag === "img") this.fire(value.endsWith("control.png") ? "load" : "error");
    }
    get src() {
      return this.srcValue;
    }
    get contentWindow(): never {
      throw new Error("SecurityError: cross-origin frame");
    }
    remove() {}
  }
  const append = (element: Element) => {
    if (element.tag !== "iframe")
      element.fire(overrides.scriptLoads && element.tag === "script" ? "load" : "error");
  };
  const location = { href: "https://localhost/share/", assign() {} };
  const page = {
    location,
    isSecureContext: true,
    crypto: { subtle: {} },
    navigator: { locks: { request() {} } },
    indexedDB: { open() {} },
    setTimeout,
    clearTimeout,
    URL,
    Date,
    Math,
    JSON,
    Promise,
    Set,
    Array,
    String,
    Error,
    addEventListener: (type: string, listener: (event: unknown) => void) =>
      listeners.set(type, [...(listeners.get(type) ?? []), listener]),
    removeEventListener() {},
    getComputedStyle: () => ({ getPropertyValue: () => "" }),
    Worker: class {
      constructor() {
        throw new Error("SecurityError: worker-src");
      }
    },
    fetch: async (url: string) => {
      const status = url.endsWith("control.png")
        ? 200
        : url.startsWith("/tasks/")
          ? 200
          : url.startsWith("/")
            ? 404
            : 403;
      return {
        status,
        headers: { get: () => (url.startsWith("/tasks/") ? "text/html" : "text/plain") },
        arrayBuffer: async () => new ArrayBuffer(0),
      };
    },
    document: {
      querySelector: () => ({ getAttribute: () => "frame-src 'none'" }),
      createElement: (tag: string) => new Element(tag),
      addEventListener() {},
      removeEventListener() {},
      body: { append },
      head: { append },
      documentElement: {},
    },
  } as Record<string, unknown>;
  page.window = page;
  page.globalThis = page;
  return createContext(page);
}

describe("the injected in-page probe", () => {
  test("is self-contained and completes in a refusing page with a passing verdict", async () => {
    const result = await runInContext(probeExpression(config), refusingPage());
    expect(checkHostileProbes(result, config)).toEqual([]);
    expect(checkPlatformFeatures(result.platform)).toEqual([]);
    expect(result.code).toEqual({
      script: "error",
      module: "error",
      worker: "threw",
      stylesheet: "error",
      css: "error",
    });
  });
  test("reports a script that loads", async () => {
    const result = await runInContext(probeExpression(config), refusingPage({ scriptLoads: true }));
    expect(checkHostileProbes(result, config).join("\n")).toMatch(/as script/);
  });
});

describe("bundled origin and CSP (E5, E6)", () => {
  test("needs all four platform features", () => {
    const all = { secureContext: true, webCrypto: true, webLocks: true, indexedDb: true };
    expect(checkPlatformFeatures(all)).toEqual([]);
    expect(checkPlatformFeatures({ ...all, webLocks: false })).toEqual([
      "Bundled origin lacks webLocks",
    ]);
    expect(checkPlatformFeatures(null)).toEqual(["Missing platform feature evidence"]);
  });
  test("accepts the policy the native build writes", () => {
    const html = addCsp("<html><head><script>boot()</script></head><body></body></html>");
    const policy = /content="([^"]*)"/.exec(html)?.[1];
    expect(checkBundledCsp(policy)).toEqual([]);
  });
  test.each([
    ["missing", null, /no Content-Security-Policy/],
    [
      "frames allowed",
      "default-src 'none'; script-src https://localhost/_next/static/; worker-src x; style-src x; object-src 'none'; frame-src https:",
      /frame-src/,
    ],
    [
      "bare self",
      "default-src 'none'; script-src 'self'; worker-src x; style-src x; object-src 'none'; frame-src 'none'",
      /'self'/,
    ],
    [
      "device files as script",
      "default-src 'none'; script-src https://localhost/_capacitor_file_/; worker-src x; style-src x; object-src 'none'; frame-src 'none'",
      /script-src admits/,
    ],
    [
      "any https worker",
      "default-src 'none'; script-src x; worker-src https:; style-src x; object-src 'none'; frame-src 'none'",
      /worker-src admits/,
    ],
    [
      "no style-src",
      "default-src 'none'; script-src x; worker-src x; object-src 'none'; frame-src 'none'",
      /no style-src/,
    ],
    [
      "JavaScript eval",
      "default-src 'none'; script-src x 'unsafe-eval'; worker-src x; style-src x; object-src 'none'; frame-src 'none'",
      /eval or inline/,
    ],
    [
      "inline script",
      "default-src 'none'; script-src x 'unsafe-inline'; worker-src x; style-src x; object-src 'none'; frame-src 'none'",
      /eval or inline/,
    ],
    [
      "upper-case eval keyword",
      "default-src 'none'; script-src x 'UNSAFE-EVAL'; worker-src x; style-src x; object-src 'none'; frame-src 'none'",
      /script-src allows eval or inline/,
    ],
    [
      "upper-case bare self",
      "default-src 'none'; script-src 'SELF'; worker-src x; style-src x; object-src 'none'; frame-src 'none'",
      /'self'/,
    ],
    [
      "inline script through script-src-elem",
      "default-src 'none'; script-src x; script-src-elem x 'unsafe-inline'; worker-src x; style-src x; object-src 'none'; frame-src 'none'",
      /script-src-elem allows eval or inline/,
    ],
    [
      "inline handlers through script-src-attr",
      "default-src 'none'; script-src x; script-src-attr 'unsafe-hashes' 'sha256-x'; worker-src x; style-src x; object-src 'none'; frame-src 'none'",
      /script-src-attr allows eval or inline/,
    ],
    [
      "'unsafe-hashes' in script-src",
      "default-src 'none'; script-src x 'unsafe-hashes'; worker-src x; style-src x; object-src 'none'; frame-src 'none'",
      /script-src allows eval or inline/,
    ],
    [
      "device files through script-src-elem",
      "default-src 'none'; script-src x; script-src-elem https://localhost/_capacitor_file_/; worker-src x; style-src x; object-src 'none'; frame-src 'none'",
      /script-src-elem admits/,
    ],
    [
      "upper-case directive name",
      "default-src 'none'; SCRIPT-SRC x 'Unsafe-Inline'; worker-src x; style-src x; object-src 'none'; frame-src 'none'",
      /script-src allows eval or inline/,
    ],
  ])("rejects a policy with %s", (_label, policy, message) => {
    expect(checkBundledCsp(policy).join("\n")).toMatch(message);
  });
  test("wasm-unsafe-eval stays allowed in any case", () => {
    expect(
      checkBundledCsp(
        "default-src 'none'; script-src x 'WASM-UNSAFE-EVAL'; worker-src x; style-src x; object-src 'none'; frame-src 'none'",
      ),
    ).toEqual([]);
  });
  test.each([
    ["inline", "inline"],
    ["eval", "eval"],
    ["wasm-eval", "wasm-eval"],
    ["trusted-types-policy", "trusted-types-policy"],
    ["trusted-types-sink", "trusted-types-sink"],
    ["", "inline"],
    [null, "inline"],
    ["https://127.0.0.1:8443/pod/private.txt?code=secret", "https://127.0.0.1:8443"],
    ["data:text/html,secret", "data:"],
    ["self", "other"],
    ["password=hunter2", "other"],
    ["inline secret", "other"],
    ["trusted-types-SECRET value", "other"],
  ])("records the CSP violation source %j as %j", (blocked, expected) => {
    expect(cspViolationSource(blocked)).toBe(expected);
  });
  test("the violation source function runs standalone, as the Android recorder injects it", () => {
    const injected = runInContext(`(${cspViolationSource.toString()})`, createContext({ URL }));
    expect(injected("wasm-eval")).toBe("wasm-eval");
    expect(injected("token=x")).toBe("other");
    expect(injected("https://a.example/x?y")).toBe("https://a.example");
  });
  test("violations and missing evidence fail", () => {
    expect(checkNoViolations([], "startup")).toEqual([]);
    expect(checkNoViolations(["script-src inline"], "startup")[0]).toMatch(/script-src inline/);
    expect(checkNoViolations(undefined, "startup")).toHaveLength(1);
  });
});

describe("deep link, client navigation and offline start (MOB-P3c)", () => {
  const step = {
    documentBefore: "a",
    documentAfter: "a",
    pathBefore: "/drive/p/x",
    pathAfter: "/drive/my",
    rendered: true,
  };
  test("client navigation keeps the document and changes the route", () => {
    expect(checkClientNavigation(step, "Back")).toEqual([]);
    expect(checkClientNavigation({ ...step, documentAfter: "b" }, "Back")[0]).toMatch(/reloaded/);
    expect(
      checkClientNavigation({ ...step, documentBefore: null, documentAfter: null }, "Back"),
    ).toHaveLength(1);
    expect(checkClientNavigation({ ...step, pathAfter: step.pathBefore }, "Back")[0]).toMatch(
      /did not change/,
    );
    expect(checkClientNavigation({ ...step, rendered: false }, "Back")[0]).toMatch(/render/);
  });
  const offline = {
    airplaneMode: "1",
    reverseRemoved: true,
    startPath: "/drive/my/",
    signInPath: "/signin/",
    webIdForm: true,
    updateScreen: false,
    startRendered: true,
    signInLink: true,
    offlineNotice: true,
    onLine: false,
    externalFetch: "failed",
    podFetch: "failed",
  };
  test("an offline cold start reaches the sign-in card", () => {
    expect(checkOfflineStart(offline)).toEqual([]);
    for (const change of [
      { airplaneMode: "0" },
      { reverseRemoved: false },
      { startPath: "/welcome/" },
      { startRendered: false },
      { signInLink: false },
      { offlineNotice: false },
      { signInPath: "/drive/my/" },
      { webIdForm: false },
      { updateScreen: true },
      { onLine: true },
      { onLine: undefined },
      { externalFetch: "reached" },
      { podFetch: "reached" },
      { podFetch: undefined },
    ])
      expect(checkOfflineStart({ ...offline, ...change })).not.toEqual([]);
  });
});

describe("hostile shares (MOB-07b)", () => {
  test("mirrors the native inbox's file-name sanitising", () => {
    expect(nativeShareName("../../../files/evil.html")).toBe("_.._.._files_evil.html");
    expect(nativeShareName("..\\..\\x")).toBe("_.._x");
    expect(nativeShareName("a\u0000b\nc")).toBe("a_b_c");
    expect(nativeShareName(" ...")).toBe("shared-file");
    expect(nativeShareName("x".repeat(300))).toHaveLength(255);
    // Java's \s and trim() see ASCII spaces only; the same vectors are in ShareStoreTest.java.
    expect(nativeShareName(" . a b  ")).toBe("a b");
    expect(nativeShareName("\u00a0name\u00a0")).toBe("\u00a0name\u00a0");
    expect(nativeShareName(".\u2028x\ufeff")).toBe("\u2028x\ufeff");
    expect(nativeShareName("\t.x\n")).toBe("_.x_");
  });

  test("counts the receiver's debug outcome lines by tag (sst-tp82 L6)", () => {
    const log = [
      "--------- beginning of main",
      "12-16 10:00:00.000  1234  1250 I SuiteShareReceiver: share refused",
      "I/SuiteShareReceiver( 1234): share refused\r",
      "12-16 10:00:01.000  1234  1250 I SuiteShareReceiver: share stored",
      "12-16 10:00:01.000  1234  1250 I OtherTag: share refused",
      "12-16 10:00:01.000  1234  1250 I SuiteShareReceiver: share refused later",
    ].join("\n");
    expect(shareOutcomes(log)).toEqual({ refused: 2, stored: 1 });
    expect(shareOutcomes("")).toEqual({ refused: 0, stored: 0 });
    expect(SHARE_OUTCOME_TAG).toBe("SuiteShareReceiver");
    const source = readFileSync(
      new URL(
        "../android/app/src/main/java/org/jeswr/suite/ShareReceiverActivity.java",
        import.meta.url,
      ),
      "utf8",
    );
    expect(source).toContain(`OUTCOME_TAG = "${SHARE_OUTCOME_TAG}"`);
    expect(source).toContain(
      'if (BuildConfig.DEBUG) Log.i(OUTCOME_TAG, ok ? "share stored" : "share refused");',
    );
  });
  const batch = "0123abcd-0000-4000-8000-0123456789ab";
  const staged = {
    displayName: "../../../files/evil.html",
    nativeName: "_.._.._files_evil.html",
    inbox: [`${batch}/item-0`, `${batch}/batch.properties`],
    stray: [],
  };
  test("a traversal display name stays one inert segment in a neutral layout", () => {
    expect(checkStagedShare(staged)).toEqual([]);
    expect(checkStagedShare({ ...staged, nativeName: "../../../files/evil.html" })).toHaveLength(2);
    expect(checkStagedShare({ ...staged, inbox: [`${batch}/batch.properties`] })[0]).toMatch(
      /no staged item/,
    );
    expect(checkStagedShare({ ...staged, inbox: [...staged.inbox, "evil.html"] })[0]).toMatch(
      /unexpected/,
    );
    expect(checkStagedShare({ ...staged, stray: ["./files/evil.html"] })[0]).toMatch(
      /reached the app's storage/,
    );
  });
  const control = { id: batch, items: [{ kind: "text", text: "control" }] };
  test("only the control share survives refused sources", () => {
    expect(checkRefusedShares([control], "control", ["s1", "s2"])).toEqual([]);
    expect(
      checkRefusedShares(
        [control, { id: "x", items: [{ kind: "text", text: "s2 tag" }] }],
        "control",
        ["s1", "s2"],
      ),
    ).toEqual([
      "A refused share's text reached the inbox (share 2)",
      "Inbox does not hold exactly the control share",
    ]);
    expect(
      checkRefusedShares(
        [
          {
            id: batch,
            items: [
              { kind: "text", text: "control" },
              { kind: "file", name: "f" },
            ],
          },
        ],
        "control",
        [],
      ),
    ).toHaveLength(1);
    expect(checkRefusedShares([], "control", [])).toHaveLength(1);
    expect(checkRefusedShares(undefined, "control", [])).toEqual([
      "Missing pending-share evidence",
    ]);
  });
  test("readChunk traversal needs a working control and every attempt rejected", () => {
    expect(
      checkChunkTraversal({ control: "resolved", attempts: ["rejected", "rejected"] }),
    ).toEqual([]);
    expect(checkChunkTraversal({ control: "rejected", attempts: ["rejected"] })[0]).toMatch(
      /vacuous/,
    );
    expect(
      checkChunkTraversal({ control: "resolved", attempts: ["rejected", "resolved"] }),
    ).toHaveLength(1);
    expect(checkChunkTraversal({ control: "resolved", attempts: [] })).toHaveLength(1);
  });
  test("refused-stream intents carry the sentinel with the stream", () => {
    const args = refusedStreamIntent(
      "file:///data/user/0/org.jeswr.suite/shared_prefs/a.xml",
      "s1",
    );
    expect(args.slice(args.indexOf("--eu"), args.indexOf("--eu") + 3)).toEqual([
      "--eu",
      "android.intent.extra.STREAM",
      "file:///data/user/0/org.jeswr.suite/shared_prefs/a.xml",
    ]);
    expect(args.slice(args.indexOf("--es"), args.indexOf("--es") + 3)).toEqual([
      "--es",
      "android.intent.extra.TEXT",
      "s1",
    ]);
    expect(refusedStreamIntent("content://0@a.b/c.html", "s")).toContain("content://0@a.b/c.html");
    for (const bad of ["https://x/y", "content://a b", "file://relative", "content://a/'quote"])
      expect(() => refusedStreamIntent(bad, "s")).toThrow();
  });
  test("sender options name MIME, display, grant and text explicitly", () => {
    const args = senderIntent("a.html", Buffer.from("x"), {
      mime: "text/html",
      display: "../../evil.html",
      grant: false,
      text: "sentinel",
    });
    expect(args.slice(-12)).toEqual([
      "--es",
      "mime",
      "text/html",
      "--es",
      "display",
      "../../evil.html",
      "--es",
      "grant",
      "false",
      "--es",
      "text",
      "sentinel",
    ]);
    expect(senderIntent("a.pdf", Buffer.from("x"))).not.toContain("grant");
    expect(() => senderIntent("a.html", Buffer.from("x"), { mime: "Text/HTML; x" })).toThrow();
    expect(() => senderIntent("a.html", Buffer.from("x"), { display: "" })).toThrow();
    expect(() => senderIntent("a.html", Buffer.from("x"), { display: "x".repeat(256) })).toThrow();
    expect(() => senderIntent("a.js", Buffer.from("x"))).toThrow();
  });
});
