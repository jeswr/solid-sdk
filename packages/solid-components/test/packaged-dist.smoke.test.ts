// AUTHORED-BY Claude Opus 4.8 (Fable unavailable) — re-review/upgrade candidate

// Exercise the packaged JS produced by the workspace build without regenerating
// it in the test. A Node worker runs esbuild outside jsdom.
import { join } from "node:path";
import { text } from "node:stream/consumers";
import { pathToFileURL } from "node:url";
import { Worker } from "node:worker_threads";
import { beforeAll, describe, expect, it } from "vitest";

// The vitest process runs from the package root (cwd). Resolve dist/ from there so
// we exercise the built artifact rather than a transformed src/ path.
const root = process.cwd();
const distIndexPath = join(root, "dist", "index.js");
const distReactPath = join(root, "dist", "react", "index.js");
// Dynamic-import the built ESM by its file:// URL (a bare path import is not ESM-resolvable).
const distIndexUrl = pathToFileURL(distIndexPath).href;
const distReactUrl = pathToFileURL(distReactPath).href;

/** Packages that MUST be inlined (absent as bare imports) in the built dist. */
const MUST_BE_INLINED = [
  "@ulb-darmstadt/shacl-form",
  "n3",
  "shacl-engine",
  "@jeswr/fetch-rdf",
  "jsonld-context-parser",
  "canonicalize",
  "lit",
  "jsonld",
  "rdfxml-streaming-parser",
  "leaflet",
  "@ro-kit/ui-widgets",
  "uuid",
  // The Phase-1 data-model bindings — off-npm @jeswr packages + @solid/object —
  // must ALSO be inlined so a `github:jeswr/solid-components#main` install loads with
  // NO data-model dep installed (they are devDeps, bundled into dist, not declared
  // runtime deps a consumer resolves).
  "@jeswr/solid-task-model",
  "@jeswr/solid-task-model/task",
  "@jeswr/solid-task-model/contacts",
  "@jeswr/solid-bookmark",
  "@jeswr/solid-chat-interop",
  "@solid/object",
  "@solid/object/webid",
  "@rdfjs/wrapper",
];

/**
 * The ONLY specifiers allowed to remain external in the built (BROWSER) dist.
 * Deliberately strict: a Node builtin appearing here is a FAILURE — these are
 * browser Web Components, and a `node:crypto` / `buffer` import breaks browser
 * bundlers (this exact regression was caught by roborev when the build used
 * `platform:"node"`). So the allow-list contains NO node builtin.
 */
const ALLOWED_EXTERNAL = new Set([
  "@jeswr/guarded-fetch", // dynamic import, optional remote-source guard only
  "react",
  "react-dom",
  "react/jsx-runtime",
  "@lit/react",
  "<runtime>", // esbuild's internal runtime-helpers sentinel (not a real module)
]);

/** Node builtin module names — their presence in the BROWSER dist is a failure. */
const NODE_BUILTIN_RE = /^node:/;

function isAllowedExternal(spec: string): boolean {
  return ALLOWED_EXTERNAL.has(spec);
}

let distExternals: Set<string>;

beforeAll(async () => {
  // Keep esbuild in Node's own JS realm, outside jsdom's TextEncoder shim.
  const worker = new Worker(join(root, "scripts/dist-imports.mjs"), { stdout: true });
  const [json] = await Promise.all([
    text(worker.stdout),
    new Promise<void>((resolve, reject) => {
      worker.once("error", reject);
      worker.once("exit", (code) => {
        if (code === 0) resolve();
        else reject(new Error(`Dist analysis exited with code ${code}`));
      });
    }),
  ]);
  distExternals = new Set(JSON.parse(json) as string[]);
}, 120_000);

describe("§8 packaged-dist load smoke test", () => {
  it("the built dist inlines every required dep + externalises only allowed peers", () => {
    const all = distExternals;
    for (const pkg of MUST_BE_INLINED) {
      expect
        .soft(all.has(pkg), `${pkg} must be INLINED, but the dist imports it as a bare module`)
        .toBe(false);
    }
    // Whatever DOES remain external must be on the (strict) allow-list.
    for (const spec of all) {
      expect
        .soft(isAllowedExternal(spec), `unexpected external import in dist: "${spec}"`)
        .toBe(true);
    }
    // BROWSER-LOAD GUARD: no Node builtin may be external (it would break browser
    // bundlers). This catches a regression to platform:"node" (roborev's High).
    for (const spec of all) {
      expect
        .soft(NODE_BUILTIN_RE.test(spec), `Node builtin "${spec}" must not be in the browser dist`)
        .toBe(false);
    }
  });

  it("imports the built dist/index.js with NO optional peer installed", async () => {
    // A bare `import` of the built ESM. If the dist tried to resolve jsonld /
    // rdfxml-streaming-parser / leaflet (none of which a consumer installs), this
    // import would throw ERR_MODULE_NOT_FOUND. It does not, because they're inlined.
    const mod = await import(distIndexUrl);
    expect(typeof mod.DataController).toBe("function");
    expect(typeof mod.serializeTurtle).toBe("function");
    expect(typeof mod.JeswrShaclView).toBe("function");
    expect(typeof mod.NotFoundError).toBe("function");
    expect(typeof mod.resolveGraphToTurtle).toBe("function");
    // The Phase-1 per-class elements + the composer + the resolver are all present.
    expect(typeof mod.JeswrTaskList).toBe("function");
    expect(typeof mod.JeswrContactList).toBe("function");
    expect(typeof mod.JeswrProfileCard).toBe("function");
    expect(typeof mod.JeswrBookmarkList).toBe("function");
    expect(typeof mod.JeswrMessageList).toBe("function");
    expect(typeof mod.JeswrCollection).toBe("function");
    expect(typeof mod.SolidView).toBe("function");
    expect(typeof mod.resolveComponent).toBe("function");
    expect(Array.isArray(mod.RESOLVER_ENTRIES)).toBe(true);
    // Phase-2 WRITE path: the DataWriter + the editable form base + the per-class forms.
    expect(typeof mod.DataWriter).toBe("function");
    expect(typeof mod.WriteScopeError).toBe("function");
    expect(typeof mod.UnconditionalOverwriteError).toBe("function");
    expect(typeof mod.WriteConflictError).toBe("function");
    expect(typeof mod.resolveAndHarden).toBe("function");
    expect(typeof mod.JeswrShaclForm).toBe("function");
    expect(typeof mod.JeswrTaskForm).toBe("function");
    expect(typeof mod.JeswrContactForm).toBe("function");
    expect(typeof mod.JeswrBookmarkForm).toBe("function");
  });

  it("the dist registers EVERY custom element + DataController works end-to-end", async () => {
    await import(distIndexUrl);
    for (const tag of [
      "jeswr-shacl-view",
      "jeswr-task-list",
      "jeswr-contact-list",
      "jeswr-profile-card",
      "jeswr-bookmark-list",
      "jeswr-message-list",
      "jeswr-collection",
      "solid-view",
      // Phase-2 editable elements.
      "jeswr-shacl-form",
      "jeswr-task-form",
      "jeswr-contact-form",
      "jeswr-bookmark-form",
    ]) {
      expect(customElements.get(tag), `${tag} must be registered by the dist`).toBeDefined();
    }

    const { DataController } = await import(distIndexUrl);
    const fetchStub = async () =>
      new Response('<https://x.example/a> <https://x.example/p> "v" .', {
        status: 200,
        headers: { "Content-Type": "text/turtle" },
      });
    const dc = new DataController({ fetch: fetchStub });
    const result = await dc.read("https://x.example/a");
    expect(result.dataset).toBeDefined();
    expect(
      result.dataset
        .getObjects("https://x.example/a", "https://x.example/p", null)
        .map((o: { value: string }) => o.value),
    ).toContain("v");
  });

  it("the built dist/react/index.js loads + re-exports the API", async () => {
    const mod = await import(distReactUrl);
    expect(typeof mod.DataController).toBe("function");
    expect(typeof mod.JeswrShaclView).toBe("function");
  });
});
