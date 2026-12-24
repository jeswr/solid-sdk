// AUTHORED-BY Codex GPT-6.1 Sol
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "vite";
import { expect, it } from "vitest";
import { WorkerHost } from "../src/engine/worker/proxy.js";
import { bundledWorker } from "./helpers/worker.js";

it.each(["production", "artifact"])("exports a trace from the emitted %s worker", async (mode) => {
  const out = await mkdtemp(join(tmpdir(), "errand-trace-build-"));
  try {
    await build({ mode, logLevel: "error", build: { outDir: out } });
    let workerPath: string;
    if (mode === "artifact") {
      const html = await readFile(join(out, "index.html"), "utf8");
      expect(html).not.toContain("__VITE_PRELOAD__");
      const source = html.match(
        /<script type="module" data-errand-artifact>([\s\S]+?)<\/script>/,
      )?.[1];
      if (!source) throw new Error("Missing artifact worker source");
      workerPath = join(out, "trace-worker.mjs");
      await writeFile(workerPath, source);
    } else {
      const assets = join(out, "assets");
      let worker: string | undefined;
      for (const name of await readdir(assets)) {
        if (!name.endsWith(".js")) continue;
        const source = await readFile(join(assets, name), "utf8");
        expect(source, name).not.toContain("__VITE_PRELOAD__");
        const workerName = source.match(/new Worker\(new URL\(["`][^"`]*\/([^/"`]+\.js)["`]/)?.[1];
        if (workerName) worker = workerName;
      }
      if (!worker) throw new Error("Missing production worker");
      workerPath = join(assets, worker);
    }
    const host = await WorkerHost.open(bundledWorker(pathToFileURL(workerPath).href), {
      commit: "trace-build-test",
      demoMode: true,
    });
    try {
      await host.setMandate(await host.mandateDraft());
      await host.tools.explainRules();
      const trace = await host.compactTrace();
      expect(trace.schema).toBe("agent-trace/0.2");
      expect(trace.events.length).toBeGreaterThan(0);
      expect(trace.droppedEvents).toBe(0);
    } finally {
      await host.close();
    }
  } finally {
    await rm(out, { recursive: true, force: true });
  }
});
