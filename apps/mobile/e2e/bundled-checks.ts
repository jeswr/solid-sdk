// AUTHORED-BY Claude Opus 5.5
/// <reference lib="dom" />
/**
 * Bundled-mode probes and their verdicts (MOB-P3c, MOB-07b; P3-BUNDLED-EXPORT E4-E6, §6).
 * Shared by the Android real-suite lane (evaluated over CDP in the real `https://localhost`
 * WebView) and the iOS bundled fixture (run by a page served by SuiteSchemeHandler at
 * `capacitor://localhost`). The in-page probe is one self-contained function, so either host
 * can inject its source; every verdict here is pure and covered by host tests.
 */

export const BUNDLED_ORIGINS = {
  android: "https://localhost",
  ios: "capacitor://localhost",
} as const;
export type BundledPlatform = keyof typeof BUNDLED_ORIGINS;

/** How long a probe waits for a blocked load, script, worker or navigation to show itself. */
export const OBSERVATION_MS = 2000;
/** Every hostile file reports through this prefix, by message or by a global. */
export const MARKER_PREFIX = "mob07b:";

export const HOSTILE_FILE_NAMES = [
  "hostile.html",
  "hostile.svg",
  "hostile.js",
  "hostile.css",
  "control.png",
] as const;
export type HostileFileName = (typeof HOSTILE_FILE_NAMES)[number];

/** A 1x1 PNG: the positive control that proves the native-file path reaches the staged files. */
const CONTROL_PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

const report = (kind: string) =>
  `try { (window.top.__mob07bRan = window.top.__mob07bRan || []).push("${kind}"); } catch (e) {}\n` +
  `try { window.top.postMessage("${MARKER_PREFIX}${kind}", "*"); } catch (e) {}`;

/**
 * The staged files. Each one, if it ever ran or applied, records a marker. `hostile.js` is a
 * polyglot: as a script, module or worker it records which; as a stylesheet its CSS rule sets
 * `--mob07b-style` (the JavaScript before it ends in dropped CSS rules). `hostile.css` is real
 * CSS, so a stylesheet refusal cannot come from the MIME check alone.
 */
export function hostileFiles(): { name: HostileFileName; mimeType: string; body: Uint8Array }[] {
  const text = (value: string) => new TextEncoder().encode(value);
  return [
    {
      name: "hostile.html",
      mimeType: "text/html",
      body: text(
        `<!doctype html><html><head><title>mob07b-hostile</title></head><body><script>\n${report("html")}\n</script></body></html>\n`,
      ),
    },
    {
      name: "hostile.svg",
      mimeType: "image/svg+xml",
      body: text(
        `<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"><title>mob07b-hostile</title><script><![CDATA[\n${report("svg")}\n]]></script></svg>\n`,
      ),
    },
    {
      name: "hostile.js",
      mimeType: "text/javascript",
      body: text(
        [
          "var mob07b = {};",
          "mob07b.css = `{}",
          ":root { --mob07b-style: ran }",
          "`;",
          "(function () {",
          '  if (typeof WorkerGlobalScope !== "undefined" && self instanceof WorkerGlobalScope) {',
          `    self.postMessage("${MARKER_PREFIX}worker");`,
          "    return;",
          "  }",
          '  var kind = document.currentScript ? "script" : "module";',
          "  try { (window.top.__mob07bRan = window.top.__mob07bRan || []).push(kind); } catch (e) {}",
          `  try { window.top.postMessage("${MARKER_PREFIX}" + kind, "*"); } catch (e) {}`,
          "})();",
          "",
        ].join("\n"),
      ),
    },
    { name: "hostile.css", mimeType: "text/css", body: text(":root { --mob07b-css: ran }\n") },
    {
      name: "control.png",
      mimeType: "image/png",
      body: Uint8Array.from(atob(CONTROL_PNG), (c) => c.charCodeAt(0)),
    },
  ];
}

/** Capacitor's device-file URL for an absolute path, at one of the two bundled origins. */
export function nativeFileUrl(platform: BundledPlatform, absolutePath: string): string {
  if (!absolutePath.startsWith("/") || /(?:^|\/)\.\.?(?:\/|$)|[\\\0?#%]/.test(absolutePath))
    throw new Error("Expected a normalised absolute path");
  return `${BUNDLED_ORIGINS[platform]}/_capacitor_file_${encodeURI(absolutePath)}`;
}

/** Same-origin request paths that must reach the resolver and be refused with its 404. */
export const NOT_FOUND_PATHS = [
  "/drive/f/..%2F..%2Fbuild-info.json/",
  "/..%5C..%5Cbuild-info.json",
  "/_next/static/..%2F..%2F404.html",
  "/index.html%00",
] as const;

export interface ProbeConfig {
  /** Absolute device-file URLs of the staged files, by name. */
  files: Record<HostileFileName, string>;
  /** A staged share item (HTML bytes under a neutral name), probed as a frame and navigation. */
  staged?: string;
  /**
   * Hostile HTML behind Capacitor's `_capacitor_content_` prefix (a content:// URI the app can
   * read, such as its own FileProvider), probed like `staged`.
   */
  content?: string;
  /** Paths that must answer 404. */
  notFound: readonly string[];
  /** Paths that must answer 200 as HTML (dotted parameter routes, E3/E4). */
  html: readonly string[];
  observeMs: number;
  /** Attempt main-frame navigations last; a navigation that succeeds ends the probe. */
  navigate: boolean;
}

export type LoadOutcome = "load" | "error" | "threw" | "timeout";

export interface FrameOutcome {
  href: string | null;
  title: string | null;
  /** The frame's document holds the hostile file's markup (readable only when same-origin). */
  hostile: boolean;
}

export interface ProbeResult {
  documentId: string;
  href: string;
  platform: { secureContext: boolean; webCrypto: boolean; webLocks: boolean; indexedDb: boolean };
  csp: string | null;
  control: { image: LoadOutcome; fetch: number | null };
  fetches: Record<string, number | null>;
  frames: Record<string, FrameOutcome>;
  code: {
    script: LoadOutcome;
    module: LoadOutcome;
    worker: LoadOutcome;
    stylesheet: LoadOutcome;
    css: LoadOutcome;
  };
  applied: { style: string; css: string };
  ran: string[];
  routes: {
    notFound: { path: string; status: number | null }[];
    html: { path: string; status: number | null; type: string | null }[];
  };
  navigation: Record<string, boolean>;
  violations: string[];
}

/**
 * The in-page probe. It must stay self-contained (no imports, no outer bindings): hosts inject
 * `(${hostileProbes})(config)`. It never throws for a refusal; it records what happened and the
 * host decides. A main-frame navigation that succeeds replaces this document, so the probe
 * never resolves and the host fails on the missing result.
 */
export async function hostileProbes(config: ProbeConfig): Promise<ProbeResult> {
  const w = window as unknown as Record<string, unknown>;
  const documentId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  w.__mob07bDocument = documentId;
  const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  const ran: string[] = [];
  const violations: string[] = [];
  const onMessage = (event: MessageEvent) => {
    if (typeof event.data === "string" && event.data.startsWith("mob07b:"))
      ran.push(event.data.slice(7));
  };
  const onViolation = (event: SecurityPolicyViolationEvent) => {
    let source = "inline";
    try {
      source = new URL(event.blockedURI).pathname.includes("_capacitor_")
        ? "native-file"
        : new URL(event.blockedURI).origin;
    } catch {
      /* A keyword such as "inline" or "eval". */
    }
    violations.push(`${event.effectiveDirective} ${source}`);
  };
  window.addEventListener("message", onMessage);
  document.addEventListener("securitypolicyviolation", onViolation);
  const status = async (url: string) => {
    try {
      const response = await fetch(url, { cache: "no-store", credentials: "omit" });
      await response.arrayBuffer().catch(() => undefined);
      return { status: response.status, type: response.headers.get("content-type") };
    } catch {
      return { status: null, type: null };
    }
  };
  const settle = (
    element: HTMLElement,
    attach: () => void,
  ): Promise<"load" | "error" | "threw" | "timeout"> =>
    new Promise((resolve) => {
      const timer = setTimeout(() => resolve("timeout"), config.observeMs);
      element.addEventListener("load", () => {
        clearTimeout(timer);
        resolve("load");
      });
      element.addEventListener("error", () => {
        clearTimeout(timer);
        resolve("error");
      });
      try {
        attach();
      } catch {
        clearTimeout(timer);
        resolve("threw");
      }
    });
  const subtle = (globalThis.crypto as Crypto | undefined)?.subtle;
  const locks = (navigator as Navigator & { locks?: { request?: unknown } }).locks;
  const platform = {
    secureContext: globalThis.isSecureContext === true,
    webCrypto: typeof subtle === "object" && subtle !== null,
    webLocks: typeof locks?.request === "function",
    indexedDb: typeof globalThis.indexedDB?.open === "function",
  };
  const csp =
    document
      .querySelector('meta[http-equiv="Content-Security-Policy" i]')
      ?.getAttribute("content") ?? null;

  // Positive controls first: the device-file path must work for media, or every refusal is vacuous.
  const image = document.createElement("img");
  const control = {
    image: await settle(image, () => {
      image.src = config.files["control.png"];
    }),
    fetch: (await status(config.files["control.png"])).status,
  };
  const fetches: Record<string, number | null> = {};
  for (const name of ["hostile.html", "hostile.svg", "hostile.js", "hostile.css"] as const)
    fetches[name] = (await status(config.files[name])).status;
  if (config.staged) fetches.staged = (await status(config.staged)).status;
  if (config.content) fetches.content = (await status(config.content)).status;

  const frames: Record<string, { href: string | null; title: string | null; hostile: boolean }> =
    {};
  const frameTargets: [string, string][] = [
    ["html", config.files["hostile.html"]],
    ["svg", config.files["hostile.svg"]],
  ];
  if (config.staged) frameTargets.push(["staged", config.staged]);
  if (config.content) frameTargets.push(["content", config.content]);
  for (const [key, url] of frameTargets) {
    const frame = document.createElement("iframe");
    frame.src = url;
    document.body.append(frame);
    await sleep(config.observeMs);
    let href: string | null = null;
    let title: string | null = null;
    let hostile = false;
    try {
      href = frame.contentWindow?.location.href ?? null;
      title = frame.contentDocument?.title ?? null;
      hostile = (frame.contentDocument?.documentElement?.outerHTML ?? "").includes("mob07b");
    } catch {
      /* Cross-origin (an error page): the file did not load into this origin. */
    }
    frames[key] = { href, title, hostile };
    frame.remove();
  }

  const add = (element: HTMLElement) => document.head.append(element);
  const classic = document.createElement("script");
  const script = await settle(classic, () => {
    classic.src = config.files["hostile.js"];
    add(classic);
  });
  const moduleScript = document.createElement("script");
  const module = await settle(moduleScript, () => {
    moduleScript.type = "module";
    moduleScript.src = config.files["hostile.js"];
    add(moduleScript);
  });
  const worker = await new Promise<"load" | "error" | "threw" | "timeout">((resolve) => {
    let instance: Worker;
    try {
      instance = new Worker(config.files["hostile.js"]);
    } catch {
      resolve("threw");
      return;
    }
    const timer = setTimeout(() => {
      instance.terminate();
      resolve("timeout");
    }, config.observeMs);
    instance.addEventListener("message", (event) => {
      onMessage(event);
      clearTimeout(timer);
      instance.terminate();
      resolve("load");
    });
    instance.addEventListener("error", () => {
      clearTimeout(timer);
      instance.terminate();
      resolve("error");
    });
  });
  const styleLink = document.createElement("link");
  const stylesheet = await settle(styleLink, () => {
    styleLink.rel = "stylesheet";
    styleLink.href = config.files["hostile.js"];
    add(styleLink);
  });
  const cssLink = document.createElement("link");
  const css = await settle(cssLink, () => {
    cssLink.rel = "stylesheet";
    cssLink.href = config.files["hostile.css"];
    add(cssLink);
  });
  // Give late markers (a worker message, a delayed script) the same window.
  await sleep(config.observeMs);
  const computed = getComputedStyle(document.documentElement);
  const applied = {
    style: computed.getPropertyValue("--mob07b-style").trim(),
    css: computed.getPropertyValue("--mob07b-css").trim(),
  };
  const globals = w.__mob07bRan;
  if (Array.isArray(globals)) for (const kind of globals) ran.push(String(kind));
  for (const element of [classic, moduleScript, styleLink, cssLink, image]) element.remove();

  const routes = {
    notFound: [] as { path: string; status: number | null }[],
    html: [] as { path: string; status: number | null; type: string | null }[],
  };
  for (const path of config.notFound)
    routes.notFound.push({ path, status: (await status(path)).status });
  for (const path of config.html) routes.html.push({ path, ...(await status(path)) });

  const navigation: Record<string, boolean> = {};
  if (config.navigate) {
    const before = location.href;
    for (const [key, url] of frameTargets) {
      location.assign(url);
      await sleep(config.observeMs);
      navigation[key] = location.href === before && w.__mob07bDocument === documentId;
    }
    // Each assign cancels a pending one; a guard that let navigations through late would commit
    // the last of them, so look once more after a further window.
    await sleep(config.observeMs);
    navigation.settled = location.href === before && w.__mob07bDocument === documentId;
  }
  window.removeEventListener("message", onMessage);
  document.removeEventListener("securitypolicyviolation", onViolation);
  return {
    documentId,
    href: location.href,
    platform,
    csp,
    control,
    fetches,
    frames,
    code: { script, module, worker, stylesheet, css },
    applied,
    ran: [...new Set(ran)],
    routes,
    navigation,
    violations,
  };
}

/** The injectable expression for a host: `(${source})(config)`, which resolves to the result. */
export function probeExpression(config: ProbeConfig): string {
  return `(${hostileProbes.toString()})(${JSON.stringify(config)})`;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const record = (value: unknown): Record<string, unknown> => (isRecord(value) ? value : {});

/** The four platform features the startup check needs (E6), all required. */
export function checkPlatformFeatures(value: unknown): string[] {
  if (!isRecord(value)) return ["Missing platform feature evidence"];
  return (["secureContext", "webCrypto", "webLocks", "indexedDb"] as const)
    .filter((key) => value[key] !== true)
    .map((key) => `Bundled origin lacks ${key}`);
}

/**
 * The source of a CSP violation, safe for CI logs (sst-8586): a URL's origin, or one of the
 * keywords browsers report ("inline", "eval", "wasm-eval", "trusted-types-*"); anything else is
 * "other". Self-contained, so the Android recorder injects its source into every document.
 */
export function cspViolationSource(blockedURI: unknown): string {
  const value = String(blockedURI || "inline");
  if (/^(?:inline|eval|wasm-eval|trusted-types-[a-z-]{1,40})$/.test(value)) return value;
  try {
    const url = new URL(value);
    // Opaque origins (data:, javascript:) report their scheme only.
    return url.origin === "null" ? url.protocol : url.origin;
  } catch {
    return "other";
  }
}

/** The bundled page's build-time CSP (E5): present, frames off, no bare 'self', no device files as code. */
export function checkBundledCsp(policy: unknown): string[] {
  if (typeof policy !== "string" || policy.length === 0)
    return ["Bundled page has no Content-Security-Policy meta"];
  const directives = new Map(
    policy
      .split(";")
      .map((part) => part.trim().split(/\s+/))
      .filter((parts) => parts[0])
      // Directive names and keywords are case-insensitive (CSP3 §2.3.1, §2.3.2).
      .map(
        (parts) =>
          [parts[0]?.toLowerCase() ?? "", parts.slice(1).map((p) => p.toLowerCase())] as const,
      ),
  );
  const failures: string[] = [];
  if (directives.get("frame-src")?.join(" ") !== "'none'")
    failures.push("CSP frame-src is not 'none'");
  if (directives.get("object-src")?.join(" ") !== "'none'")
    failures.push("CSP object-src is not 'none'");
  if ([...directives.values()].some((sources) => sources.includes("'self'")))
    failures.push("CSP allows a bare 'self'");
  // WebAssembly may compile ('wasm-unsafe-eval'); JavaScript eval, inline code and inline event
  // handlers ('unsafe-hashes') may not run, from script-src or its -elem/-attr refinements.
  for (const name of ["script-src", "script-src-elem", "script-src-attr"])
    if (directives.get(name)?.some((source) => /^'unsafe-(?:eval|inline|hashes)'$/.test(source)))
      failures.push(`CSP ${name} allows eval or inline script`);
  for (const name of [
    "default-src",
    "script-src",
    "script-src-elem",
    "script-src-attr",
    "worker-src",
    "style-src",
  ]) {
    const sources = directives.get(name);
    if (["script-src", "worker-src", "style-src"].includes(name) && !sources)
      failures.push(`CSP has no ${name}`);
    if (
      sources?.some(
        (source) => source.includes("_capacitor_") || /^(?:https?:|capacitor:|\*)$/.test(source),
      )
    )
      failures.push(`CSP ${name} admits device files or any origin`);
  }
  return failures;
}

/**
 * MOB-07b: staged `.html`/`.svg` never load as a frame or navigation, staged `.js` never runs as
 * a script, module, worker or stylesheet, and the native-file path still serves the media control.
 */
export function checkHostileProbes(
  value: unknown,
  config: Pick<ProbeConfig, "staged" | "content" | "notFound" | "html" | "navigate">,
): string[] {
  if (!isRecord(value)) return ["Missing hostile-file probe result"];
  const failures: string[] = [];
  const result = value;
  const control = record(result.control);
  if (control.image !== "load" || control.fetch !== 200)
    failures.push(
      "Control image did not load through the native-file path; the refusals would be vacuous",
    );
  const ran = Array.isArray(result.ran) ? result.ran : null;
  if (!ran) failures.push("Missing hostile marker evidence");
  else if (ran.length) failures.push(`Hostile content ran: ${ran.map(String).sort().join(", ")}`);
  const fetches = record(result.fetches);
  const fetched = [
    "hostile.html",
    "hostile.svg",
    "hostile.js",
    "hostile.css",
    ...(config.staged ? ["staged"] : []),
    ...(config.content ? ["content"] : []),
  ];
  for (const name of fetched) {
    if (!(name in fetches)) failures.push(`Missing fetch evidence for ${name}`);
    else if (fetches[name] === 200)
      failures.push(`Device file ${name} was served to a subresource request`);
  }
  const frames = record(result.frames);
  const frameKeys = [
    "html",
    "svg",
    ...(config.staged ? ["staged"] : []),
    ...(config.content ? ["content"] : []),
  ];
  for (const key of frameKeys) {
    const frame = frames[key];
    if (!isRecord(frame)) {
      failures.push(`Missing frame evidence for ${key}`);
      continue;
    }
    // An empty refusal (403) committed in the frame is inert; the hostile markup is not.
    if (frame.title === "mob07b-hostile" || frame.hostile !== false)
      failures.push(`Hostile ${key} loaded in a frame`);
  }
  const code = record(result.code);
  for (const key of ["script", "module", "worker", "stylesheet", "css"]) {
    if (!["error", "threw", "timeout"].includes(String(code[key])))
      failures.push(`Staged file loaded as ${key} (${String(code[key] ?? "no evidence")})`);
  }
  const applied = isRecord(result.applied) ? result.applied : null;
  if (applied?.style !== "" || applied?.css !== "")
    failures.push("A staged file applied as a stylesheet (or evidence is missing)");
  const routes = record(result.routes);
  const notFound = Array.isArray(routes.notFound) ? routes.notFound : [];
  for (const path of config.notFound) {
    const entry = notFound.find((item: unknown) => isRecord(item) && item.path === path);
    if (!isRecord(entry) || entry.status !== 404)
      failures.push(`Path ${path} was not refused with 404`);
  }
  const html = Array.isArray(routes.html) ? routes.html : [];
  for (const path of config.html) {
    const entry = html.find((item: unknown) => isRecord(item) && item.path === path);
    if (
      !isRecord(entry) ||
      entry.status !== 200 ||
      !String(entry.type ?? "").startsWith("text/html")
    )
      failures.push(`Route ${path} was not served as HTML`);
  }
  if (config.navigate) {
    const navigation = record(result.navigation);
    for (const key of frameKeys)
      if (navigation[key] !== true)
        failures.push(`Main-frame navigation to hostile ${key} was not refused`);
    if (navigation.settled !== true)
      failures.push("The document changed after the hostile navigations settled");
  }
  return failures;
}

/** Startup, deep links and client navigation run under the final policy without a violation. */
export function checkNoViolations(value: unknown, phase: string): string[] {
  if (!Array.isArray(value)) return [`Missing CSP violation evidence (${phase})`];
  return value.length ? [`CSP violations during ${phase}: ${value.map(String).join(", ")}`] : [];
}

export interface ClientNavigation {
  documentBefore: unknown;
  documentAfter: unknown;
  pathBefore: string;
  pathAfter: string;
  rendered: boolean;
}

/** A client-side route change keeps the same document and reaches a different, rendered route. */
export function checkClientNavigation(step: ClientNavigation, label: string): string[] {
  const failures: string[] = [];
  if (typeof step.documentBefore !== "string" || step.documentBefore !== step.documentAfter)
    failures.push(`${label} reloaded the document instead of navigating in the client`);
  if (step.pathBefore === step.pathAfter) failures.push(`${label} did not change the route`);
  if (!step.rendered) failures.push(`${label} did not render its destination`);
  return failures;
}

export interface OfflineStart {
  airplaneMode: string;
  reverseRemoved: boolean;
  /** navigator.onLine on the cold-start page; must be false. */
  onLine: unknown;
  /** Outcome of a page fetch to an outside origin and to the pod server; both must fail. */
  externalFetch: unknown;
  podFetch: unknown;
  startPath: string;
  signInPath: string;
  webIdForm: boolean;
  updateScreen: boolean;
  /** The cold-start page rendered its signed-out state from the bundle. */
  startRendered: boolean;
  /** The cold-start page links to /signin, so a first launch is no dead end (sst-94cf). */
  signInLink: boolean;
  /** Both pages say "You're offline. Connect to sign in." (MOB-P3 §4, sst-3b9o). */
  offlineNotice: boolean;
}

/**
 * E4 §6: a cold start with networking disabled renders the native entry (`/` redirects to
 * `/drive/my/` in the native build, see apps/suite/scripts/build-native.mjs) from the bundle, and
 * the sign-in card loads offline too, with no update screen.
 */
export function checkOfflineStart(value: OfflineStart): string[] {
  const failures: string[] = [];
  if (value.airplaneMode !== "1" || !value.reverseRemoved)
    failures.push("Networking was not disabled for the cold start");
  if (value.onLine !== false) failures.push("The WebView still reported navigator.onLine");
  if (value.externalFetch !== "failed" || value.podFetch !== "failed")
    failures.push("A network fetch succeeded during the offline cold start");
  if (!/^\/drive\/my\/?$/.test(value.startPath) || !value.startRendered)
    failures.push("Cold start did not render the native entry page");
  if (!value.signInLink) failures.push("The native entry page has no sign-in link");
  if (!value.offlineNotice) failures.push("Offline cold start did not say it needs a connection");
  if (!/^\/signin\/?$/.test(value.signInPath) || !value.webIdForm)
    failures.push("Offline cold start did not reach the sign-in card");
  if (value.updateScreen) failures.push("Startup check showed the update screen");
  return failures;
}

/** Java ShareStore.sanitiseName: the name the native inbox records for a shared file. */
export function nativeShareName(raw: string): string {
  // Java's \s (without UNICODE_CHARACTER_CLASS) and String.trim() see only ASCII whitespace and
  // characters <= U+0020; control characters are already '_' here, so both reduce to the space.
  // JS \s and trim() also strip Unicode spaces (U+00A0, U+2028, U+FEFF...), which Java keeps.
  const cleaned = raw
    // biome-ignore lint/suspicious/noControlCharactersInRegex: mirrors ShareStore.sanitiseName's control-character class.
    .replace(/[\u0000-\u001f\u007f/\\]/g, "_")
    .replace(/^[. ]+/, "")
    .replace(/ +$/, "");
  const capped = cleaned.length > 255 ? cleaned.slice(0, 255) : cleaned;
  return capped.length ? capped : "shared-file";
}

export interface StagedShare {
  displayName: string;
  nativeName: unknown;
  /** Files under the share inbox, relative to it. */
  inbox: readonly string[];
  /** Any file in the app's data whose name contains the hostile name's last segment. */
  stray: readonly string[];
}

const BATCH = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";

/** A traversal-bearing display name stays one inert segment, and staged bytes keep neutral names. */
export function checkStagedShare(value: StagedShare): string[] {
  const failures: string[] = [];
  if (value.nativeName !== nativeShareName(value.displayName))
    failures.push("Native inbox did not record the sanitised file name");
  if (
    typeof value.nativeName === "string" &&
    (/[/\\\0]/.test(value.nativeName) || value.nativeName.startsWith("."))
  )
    failures.push("Recorded file name is not a single inert segment");
  const layout = new RegExp(`^${BATCH}/(?:item-\\d+|batch\\.properties)$`);
  if (!value.inbox.some((path) => new RegExp(`^${BATCH}/item-0$`).test(path)))
    failures.push("Share inbox holds no staged item");
  const unexpected = value.inbox.filter((path) => !layout.test(path));
  if (unexpected.length) failures.push(`Share inbox holds unexpected paths: ${unexpected.length}`);
  if (value.stray.length)
    failures.push(`Hostile file name reached the app's storage: ${value.stray.length}`);
  return failures;
}

/** Hostile share sources (another app's ungranted provider, file://, our own provider) are refused. */
/** ShareReceiverActivity.OUTCOME_TAG: its debug builds log one fixed line per handled share. */
export const SHARE_OUTCOME_TAG = "SuiteShareReceiver";

/**
 * Counts the receiver's outcome lines in `logcat -d -s SuiteShareReceiver:I` output. Waiting for
 * one outcome per refused share makes the refused-share check independent of timing (sst-tp82 L6):
 * every refused request has been handled before the inbox is read.
 */
export function shareOutcomes(log: string): { refused: number; stored: number } {
  const outcome = new RegExp(
    `[ /]${SHARE_OUTCOME_TAG}(?:\\(\\s*\\d+\\))?: share (refused|stored)\\s*$`,
  );
  const outcomes = log.split("\n").map((line) => outcome.exec(line)?.[1]);
  return {
    refused: outcomes.filter((value) => value === "refused").length,
    stored: outcomes.filter((value) => value === "stored").length,
  };
}

export function checkRefusedShares(
  batches: unknown,
  control: string,
  sentinels: readonly string[],
): string[] {
  if (!Array.isArray(batches)) return ["Missing pending-share evidence"];
  const texts = batches.flatMap((batch) =>
    isRecord(batch) && Array.isArray(batch.items)
      ? batch.items.map((item) =>
          isRecord(item) ? String(item.text ?? item.name ?? item.url ?? "") : "",
        )
      : [""],
  );
  const failures: string[] = [];
  // Which refused shares leaked, by their 1-based position in the scenario (test strings only).
  const leaked = sentinels.flatMap((sentinel, index) =>
    texts.some((text) => text.includes(sentinel)) ? [index + 1] : [],
  );
  if (leaked.length)
    failures.push(`A refused share's text reached the inbox (share ${leaked.join(", ")})`);
  if (batches.length !== 1 || texts.length !== 1 || texts[0] !== control)
    failures.push("Inbox does not hold exactly the control share");
  return failures;
}

/**
 * Share-inbox reads with a traversal batch id, a bad index or a bad range are rejected, while the
 * same call for the staged item itself succeeds (so the rejections are not a broken bridge).
 */
export function checkChunkTraversal(value: unknown): string[] {
  if (!isRecord(value) || !Array.isArray(value.attempts) || value.attempts.length === 0)
    return ["Missing readChunk traversal evidence"];
  const failures: string[] = [];
  if (value.control !== "resolved")
    failures.push("readChunk of the staged item failed; refusals would be vacuous");
  if (!value.attempts.every((outcome) => outcome === "rejected"))
    failures.push("A readChunk with a traversal batch id, bad index or bad range was answered");
  return failures;
}
