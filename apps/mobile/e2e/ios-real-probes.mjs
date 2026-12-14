// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { checkBundledCsp } from "./bundled-checks.ts";
import { PDF_NAME } from "./pdf-handoff.mjs";
import { CLIENT_ID } from "./real-suite-checks.ts";

/** Self-contained for use as a WKUserScript. Refusals require the actual plugin error code. */
export async function checkShareChunks(read, batchId) {
  const cap = 512 * 1024;
  const valid = { batchId, index: 0, offset: 0, length: cap + 1 };
  const first = await read(valid);
  const tail = await read({ ...valid, offset: cap });
  const end = await read({ ...valid, offset: cap + 4 });
  if (
    first.data !== btoa("a".repeat(cap)) ||
    first.eof !== false ||
    tail.data !== btoa("tail") ||
    tail.eof !== true ||
    end.data !== "" ||
    end.eof !== true
  )
    return false;
  for (const bad of [
    { batchId: `../${batchId}` },
    { batchId: `${batchId}/../${batchId}` },
    { index: -1 },
    { index: 1 },
    { length: -1 },
    { offset: -1 },
    { offset: 0.5 },
    { offset: 100 * 1024 * 1024 + 1 },
  ]) {
    try {
      await read({ ...valid, ...bad });
      return false;
    } catch (error) {
      if (error?.code !== ("offset" in bad ? "INVALID_ARGUMENT" : "NOT_FOUND")) return false;
    }
  }
  return true;
}

export const previewPath = (resource) => `/drive/p/${Buffer.from(resource).toString("base64url")}`;

/** Installed on the main frame before the first document, including full URL navigations.
 * Only the public WebID and route references enter the page. CSS login runs in the system browser.
 */
async function observeSuite(config, page, sourcesRefused, checkPolicy, chunks) {
  const origin = `${location.protocol}//${location.host}`;
  if (origin !== "capacitor://localhost") return;
  const key = `mobile-real-${page}`;
  const state = JSON.parse(sessionStorage.getItem(key) ?? "null") ?? {
    origin,
    policy: true,
    violations: [],
    updateScreen: false,
  };
  const save = () => sessionStorage.setItem(key, JSON.stringify(state));
  document.addEventListener(
    "securitypolicyviolation",
    (event) => {
      state.violations.push(event.effectiveDirective || "unknown");
      save();
    },
    true,
  );
  const path = () => location.pathname.replace(/\/$/, "") || "/";
  const query = (selector) => document.querySelector(selector);
  const button = (text, scope = document) =>
    [...scope.querySelectorAll("button")].find(
      (b) => b.textContent.trim() === text && !b.matches(":disabled") && b.getClientRects().length,
    );
  const wait = async (condition) => {
    const limit = Date.now() + 90000;
    while (Date.now() < limit) {
      const value = condition();
      if (value) return value;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error("timeout");
  };
  const navigate = (next) => {
    save();
    location.assign(`${origin + next}/`);
  };
  const publish = () => {
    const output = document.createElement("textarea");
    output.readOnly = true;
    output.setAttribute("aria-label", "e2e-result");
    output.value = JSON.stringify({ page, done: true, ...state });
    output.textContent = output.value;
    document.body.append(output);
    output.scrollIntoView();
  };
  const intake = (method, args = {}) =>
    window.Capacitor.nativePromise("SuiteShareIntake", method, args);
  const pending = async () => (await intake("getPending")).batches;
  const read = (args) => intake("readChunk", args);
  try {
    await wait(() => document.readyState === "complete");
    state.policy &&=
      checkPolicy(query('meta[http-equiv="Content-Security-Policy" i]')?.content).length === 0;
    state.updateScreen ||= !!query(".native-update");
    state.platform = {
      secureContext: window.isSecureContext === true,
      webCrypto: !!window.crypto?.subtle,
      webLocks: typeof navigator.locks?.request === "function",
      indexedDb: typeof window.indexedDB?.open === "function",
    };
    if (page === "share") {
      await wait(() => path() === "/share" && button("Discard batch"));
      const items = [...document.querySelectorAll('[aria-label="Shared items"] > li')];
      state.sourcesRefused = sourcesRefused;
      state.observed = {
        path: path(),
        heading: query("h1")?.textContent,
        sessionReady: !!button("Discard batch"),
        items: items.map((li) =>
          [...li.querySelectorAll("p")]
            .slice(0, 2)
            .map((p) => p.textContent)
            .join("\n"),
        ),
      };
      const batches = await pending();
      if (batches.length !== 1 || batches[0].items.length !== 1) throw new Error("invalid batch");
      const batchId = batches[0].id;
      state.chunks = await chunks(read, batchId);
      button("Discard batch").click();
      await wait(() =>
        [...document.querySelectorAll("p")].some((p) => p.textContent === "Nothing to save"),
      );
      state.discarded = !query('[aria-label="Shared items"]');
      state.pending = (await pending()).length;
      try {
        await read({ batchId, index: 0, offset: 0, length: 1 });
      } catch (error) {
        state.staleRefused = error?.code === "NOT_FOUND";
      }
      return publish();
    }
    if (page === "empty") {
      await wait(() => path() === "/drive/my" && query("[data-drive-listing]"));
      state.pending = (await pending()).length;
      state.drive = !query('[aria-label="Shared items"]');
      return publish();
    }
    if (path() === "/" || path() === "/drive/my") {
      await wait(
        () =>
          path() === "/drive/my" &&
          [...document.querySelectorAll("h1")].some(
            (h) => h.textContent.trim() === "Sign in to open your Drive",
          ),
      );
      state.entry = path();
      return navigate("/signin");
    }
    if (path() === "/signin") {
      const input = await wait(() =>
        query('form[aria-label="Sign in with your WebID"] input:not(:disabled)'),
      );
      state.form = true;
      // The same live TLS service must be unreachable under the offline rule and reachable online.
      state.reachable = await fetch(config.clientId, {
        cache: "no-store",
        credentials: "omit",
        mode: "no-cors",
      }).then(
        () => true,
        () => false,
      );
      if (page === "offline") return publish();
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(
        input,
        config.webId,
      );
      input.dispatchEvent(new Event("input", { bubbles: true }));
      save();
      (await wait(() => button("Continue", input.form))).click();
    }
    if (path() === "/signin" || path() === "/home") {
      await wait(
        () =>
          path() === "/home" &&
          /^Good (morning|afternoon|evening), Mobile$/.test(query(".hm-header h1")?.textContent),
      );
      state.signedIn = true;
      return navigate(config.textPath);
    }
    if (path() === config.textPath) {
      // Both awaits must complete in this document. A full reload loses the stack and token.
      const text = () => query(".drv-preview-text")?.textContent;
      const marker = {};
      window.__suiteDriveDocument = marker;
      state.path = path();
      state.body = await wait(text);
      (await wait(() => query("a.drv-back"))).click();
      await wait(
        () =>
          /^\/drive\/(my$|f\/)/.test(path()) &&
          query("[data-drive-listing]") &&
          !query("[data-drive-preview]"),
      );
      state.folder = path();
      history.back();
      state.restoredBody = await wait(() => path() === state.path && text());
      state.sameDocument = window.__suiteDriveDocument === marker;
      return navigate(config.pdfPath);
    }
    if (path() === config.pdfPath) {
      const target = await wait(() => {
        const panel = query("[data-drive-preview] .drv-state");
        return (
          panel?.querySelector("h2")?.textContent === config.pdfName && button("Open PDF", panel)
        );
      });
      const marker = {};
      window.__suitePdfDocument = marker;
      target.click();
      // Only the simulator's native observer can supply the displayed Quick Look item.
      const receipt = await wait(() => window.__suiteQuickLook);
      await wait(() => button("Open PDF"));
      state.pdf = {
        ...receipt,
        openPdf: true,
        sameDocument: path() === config.pdfPath && window.__suitePdfDocument === marker,
        frames: document.querySelectorAll("iframe,frame").length,
        violations: state.violations,
      };
      return publish();
    }
    throw new Error("unexpected route");
  } catch {
    state.failed = true;
    publish();
  }
}

/** No changes to the exported HTML, manifest, CSP or hashes. No session or expected response. */
export function realSuiteScript(seed) {
  const config = {
    clientId: CLIENT_ID,
    webId: seed.account.webId,
    textPath: previewPath(seed.resource),
    pdfPath: previewPath(seed.pdf.resource),
    pdfName: PDF_NAME,
  };
  return `(page,refused) => (${observeSuite.toString()})(${JSON.stringify(config)},page,refused,(${checkBundledCsp.toString()}),(${checkShareChunks.toString()}))`;
}
