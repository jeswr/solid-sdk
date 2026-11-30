// AUTHORED-BY Codex GPT-6.1 Sol
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const site = new URL("../", import.meta.url);
const read = (path) => readFileSync(new URL(path, site), "utf8");
const index = read("index.html");
const scripts = [...index.matchAll(/<script src="(js\/[^"\n]+)"><\/script>/g)].map(([, path]) => [
  path,
  read(path),
]);

// Like the other view tests, capture the actual HTML emitted by the classic scripts.
// Only rendering sinks are stubbed: event selection and all anchor markup run unchanged.
function browser(bundle, dataDir) {
  const nodes = new Map();
  function node(selector) {
    if (!nodes.has(selector)) {
      nodes.set(selector, {
        innerHTML: "",
        style: { setProperty() {} },
        classList: { add() {}, remove() {}, toggle() {} },
        setAttribute() {},
        removeAttribute() {},
        addEventListener() {},
        closest: node,
        querySelector: (key) => (/^(?:\.(?:tick|scrub)|#ax-)/.test(key) ? null : node(key)),
        querySelectorAll: () => [],
      });
    }
    return nodes.get(selector);
  }
  const window = {
    innerWidth: 1280,
    addEventListener() {},
    matchMedia: () => ({ matches: true }),
  };
  window.self = window.top = window;
  const context = vm.createContext({
    window,
    location: { hash: "#/home" },
    history: { replaceState() {}, pushState() {} },
    document: {
      body: node("body"),
      documentElement: node("html"),
      getElementById: (id) => node(`#${id}`),
      addEventListener() {},
      dispatchEvent() {},
    },
    CustomEvent: class {},
    cancelAnimationFrame() {},
    fetch: async (url) => ({
      ok: true,
      json: async () => JSON.parse(readFileSync(join(dataDir, url.replace(/^data\//, "")), "utf8")),
    }),
  });
  vm.runInContext(bundle, context);
  for (const [filename, code] of scripts) vm.runInContext(code, context, { filename });
  return {
    ax: window.AX,
    html: () => [index, ...[...nodes.values()].map((n) => n.innerHTML)].join("\n"),
  };
}

test("navigation anchors exist in the bundled production views", async (t) => {
  const dataDir = mkdtempSync(join(tmpdir(), "explorer-navigation-"));
  t.after(() => rmSync(dataDir, { recursive: true, force: true }));
  const out = join(dataDir, "bundle.js");
  execFileSync(process.execPath, [fileURLToPath(new URL("scripts/bundle-data.mjs", site))], {
    env: { ...process.env, AX_BUNDLE_OUT: out },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const bundle = readFileSync(out, "utf8");
  const { ax } = browser(bundle, dataDir);

  await t.test("every tour stop renders its anchor for its selected event", async () => {
    assert.ok(ax.data.tours.length);
    let anchored = 0;
    for (const tour of ax.data.tours) {
      for (const stop of tour.stops) {
        const rendered = browser(bundle, dataDir);
        await rendered.ax.go(`#/${stop.view || "explore"}?${stop.state || ""}`);
        const { trace, idx } = rendered.ax.explore.state;
        assert.ok(trace, `${tour.id}: ${stop.title} must load its trace`);
        if (!stop.target) continue; // Deliberately unanchored introductory cards.
        anchored++;
        const anchors = [...rendered.html().matchAll(/\bdata-anchor="([^"]+)"/g)].map(
          ([, anchor]) => anchor,
        );
        assert.ok(
          anchors.includes(stop.target),
          `${tour.id}: ${stop.title} lacks ${stop.target} at ${trace.key} seq ${trace.events[idx].seq}`,
        );
        if (stop.target === "inspector.resolution") {
          assert.deepEqual(
            Array.from(trace.events[idx].resolution.path, (hop) => hop.kind),
            ["own-list", "root", "register"],
            "the trust narrative describes a lookup through a root to a register",
          );
        }
      }
    }
    assert.ok(anchored > 0);
  });

  await t.test("letter-suffixed clause IDs render lowercase anchors", () => {
    const { html } = ax.markdown(
      "- **UNS-13a. A prose answer.** An agent MAY answer.\n\n- **UNS-13. Say what it is.**\n",
    );
    assert.match(html, /<li id="uns-13a"><strong>UNS-13a\. A prose answer\.<\/strong>/);
    assert.match(html, /<li id="uns-13">/);
  });

  await t.test("every conformance at= target exists in its rendered specification", () => {
    assert.ok(ax.data.conformance.length, "expected the committed conformance matrices");
    const root = {};
    ax.render.conformance(root);
    const links = [...root.innerHTML.matchAll(/href="(#\/specs\?[^"]+)"/g)];
    assert.ok(links.length > 0);
    let suffixed = false;
    for (const [, href] of links) {
      const { params } = ax.parseHash(href.replaceAll("&amp;", "&"));
      ax.render.specs(root, params);
      assert.ok(root.innerHTML.includes(` id="${params.at}"`), href);
      if (params.at === "uns-13a") suffixed = true;
    }
    assert.ok(suffixed, "the production UNS-13a link must be checked");
  });
});
