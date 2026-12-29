// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-16)
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import traceData from "../js/trace-data.js";

const site = new URL("../", import.meta.url);
const read = (path) => readFileSync(new URL(path, site), "utf8");

function browser(t) {
  const dataDir = mkdtempSync(join(tmpdir(), "explorer-walkthrough-"));
  t.after(() => rmSync(dataDir, { recursive: true, force: true }));
  const bundle = join(dataDir, "bundle.js");
  execFileSync(process.execPath, [fileURLToPath(new URL("scripts/bundle-data.mjs", site))], {
    env: { ...process.env, AX_PUBLIC: "1", AX_BUNDLE_OUT: bundle },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const window = { addEventListener() {} };
  const node = {
    addEventListener() {},
    setAttribute() {},
    querySelector() {
      return null;
    },
    querySelectorAll() {
      return [];
    },
  };
  const view = { ...node };
  const context = vm.createContext({
    window,
    location: { hash: "#/home" },
    document: {
      ...node,
      getElementById: (id) => (id === "view" ? view : node),
      body: { classList: { remove() {} } },
      documentElement: { removeAttribute() {} },
    },
  });
  vm.runInContext(readFileSync(bundle, "utf8"), context);
  for (const [, script] of read("index.html").matchAll(/<script src="(js\/[^"\n]+)"><\/script>/g)) {
    vm.runInContext(read(script), context, { filename: script });
  }
  return { AX: window.AX, view, dataDir };
}

function seconds(stamp) {
  const [seconds, minutes, hours = 0] = stamp.split(":").reverse().map(Number);
  return hours * 3600 + minutes * 60 + seconds;
}

test("walkthrough chapter times increase and fall inside the caption time range", () => {
  const { chapters } = JSON.parse(read("media/chapters.json"));
  const stamp = String.raw`(?:\d{2,}:)?\d{2}:\d{2}\.\d{3}`;
  const timing = new RegExp(`^(${stamp})[ \t]+-->[ \t]+(${stamp})`, "gm");
  const cues = [...read("media/answerable-walkthrough.vtt").matchAll(timing)];
  assert.ok(cues.length, "expected timed caption cues");
  const start = Math.min(...cues.map((cue) => seconds(cue[1])));
  const end = Math.max(...cues.map((cue) => seconds(cue[2])));
  assert.ok(chapters.length, "expected walkthrough chapters");
  let previous = -Infinity;
  for (const { at, title } of chapters) {
    // Allow the opening at 0:00 when the first subtitle starts within that second.
    const opening = previous === -Infinity && at === 0 && start < 1;
    assert.ok(
      opening || (Number.isFinite(at) && at >= start && at <= end),
      `${title} is outside ${start}–${end}s`,
    );
    assert.ok(at > previous, `${title} is out of order`);
    previous = at;
  }
});

test("the walkthrough uses the public bundle", async (t) => {
  const { AX, view, dataDir } = browser(t);
  await t.test("Home gets its recording date and chapter buttons from media/chapters.json", () => {
    const recording = JSON.parse(read("media/chapters.json"));
    assert.deepEqual(JSON.parse(JSON.stringify(AX.data.walkthrough)), recording);
    assert.ok(view.innerHTML.includes(`Recorded ${AX.esc(recording.recorded)}.`));
    assert.doesNotMatch(view.innerHTML, /recorded against the current runs/);
    const buttons = /data-at="([^"]+)"><span class="t">[^<]+<\/span>([^<]+)<\/button>/g;
    assert.deepEqual(
      [...view.innerHTML.matchAll(buttons)].map(([, at, title]) => [Number(at), title]),
      recording.chapters.map(({ at, title }) => [at, AX.esc(title)]),
    );
  });
  await t.test("every shot list hash targets a registered view or an indexed trace event", () => {
    const shots = read("media/SHOTLIST.md");
    const chapters = shots.split(/^## /m).slice(1);
    assert.ok(chapters.length, "expected recording chapters");
    const hashes = chapters.flatMap((chapter) => {
      const matches = [...chapter.matchAll(/`(#\/[^`\s]+)`/g)];
      assert.ok(matches.length, `expected a starting hash for ${chapter.split("\n")[0]}`);
      return matches.map(([, hash]) => hash);
    });
    for (const hash of hashes) {
      const { view, params } = AX.parseHash(hash);
      assert.equal(params.present, "1", hash);
      assert.ok(
        AX.views.some(({ id }) => id === view),
        `view is not registered for ${hash}`,
      );
      if (view !== "explore") {
        assert.equal(typeof AX.render[view], "function", hash);
        if (params.select) assert.ok(AX.partById[params.select], hash);
        continue;
      }
      const index = AX.traceByKey[`${params.scenario}--${params.config}`];
      assert.ok(index, `trace is missing for ${hash}`);
      const file = join(dataDir, "traces", `${index.key}.json`);
      const trace = traceData.restore(JSON.parse(readFileSync(file, "utf8")));
      assert.ok(
        trace.events.some(
          (event) => event.step === Number(params.step) && event.seq === Number(params.seq),
        ),
        `event is missing for ${hash}`,
      );
    }
  });
});
