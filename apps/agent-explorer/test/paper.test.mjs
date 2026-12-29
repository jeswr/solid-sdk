// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-16)
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const source = new URL("../paper/", import.meta.url);
const published = readFileSync(new URL("index.html", source));

function build(t, markdown) {
  const stdio = ["ignore", "pipe", "pipe"];
  const pandoc = spawnSync("pandoc", ["--version"], { encoding: "utf8", stdio });
  if (pandoc.error?.code === "ENOENT") {
    t.skip("pandoc is not on PATH. Install it to verify the generated paper.");
    return;
  }
  assert.ifError(pandoc.error);
  assert.equal(pandoc.status, 0, pandoc.stderr);

  const dir = mkdtempSync(join(tmpdir(), "explorer-paper-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const paper = join(dir, "paper");
  mkdirSync(paper);
  mkdirSync(join(dir, "scripts"));
  const script = join(dir, "scripts", "build-paper.mjs");
  copyFileSync(new URL("../scripts/build-paper.mjs", import.meta.url), script);
  copyFileSync(new URL("template.html", source), join(paper, "template.html"));
  writeFileSync(join(paper, "paper.md"), markdown);
  const built = spawnSync(process.execPath, [script], { encoding: "utf8", stdio });
  assert.ifError(built.error);
  assert.equal(built.status, 0, built.stderr);
  return readFileSync(join(paper, "index.html"));
}

test("the published paper matches a fresh build byte for byte", (t) => {
  const built = build(t, readFileSync(new URL("paper.md", source)));
  if (built)
    assert.ok(built.equals(published), "Run node scripts/build-paper.mjs to refresh the paper");
});

test("the build displays the source draft date under the title and omits it from the article", (t) => {
  const built = build(
    t,
    "Draft: 2 December 2026\n\n## Abstract\n\nA *draft*.\n\n## References\n\n1. Source.\n",
  );
  if (!built) return;
  const html = built.toString();
  assert.match(html, /<p class="status">Working draft of 2 December 2026, /);
  assert.doesNotMatch(html.match(/<article>([\s\S]*?)<\/article>/)[1], /Draft:|2 December 2026/);
});

test("the published article has resolvable anchors and a figure, with no draft markup", () => {
  const html = published.toString();
  const article = html.match(/<article>([\s\S]*?)<\/article>/)[1];
  const headings = [...html.matchAll(/<h[1-6]\b[^>]*>/g)];
  assert.ok(headings.length);
  for (const [heading] of headings) assert.match(heading, /\bid="[^"]+"/);
  const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map(([, id]) => id);
  assert.equal(new Set(ids).size, ids.length, "heading and link targets must be unique");
  for (const [, id] of html.matchAll(/\bhref="#([^"/]+)"/g)) assert.ok(ids.includes(id), id);
  const figure = article.match(/<figure[^>]*id="figure-1"[^>]*>\s*<img src="([^"]+)"/);
  assert.ok(figure, "figure 1 must be rendered");
  assert.match(readFileSync(new URL(figure[1], source), "utf8"), /<svg\b/);
  assert.doesNotMatch(
    article,
    /<!--|<\/?(?:del|ins|s)\b|\{(?:\+\+|--|>>|==|~~)|^\s*(?:#{1,6}\s|```)|\]\([^)]+\)/m,
  );
  assert.doesNotMatch(article, /``|a detail for the authors to confirm/);
});

test("the published archives are the ones the supplement cites by name and SHA-256", () => {
  const cited = [
    ...readFileSync(new URL("paper.md", source), "utf8").matchAll(
      /https:\/\/answerableagents\.org\/paper\/(security-experiments-[\d.]+\.tar\.xz)\S*\s+SHA-256: ([0-9a-f]{64})/g,
    ),
  ];
  assert.deepEqual(
    cited.map(([, name]) => name).sort(),
    readdirSync(source)
      .filter((name) => name.startsWith("security-experiments-"))
      .sort(),
    "the supplement must cite every published archive",
  );
  for (const [, name, sum] of cited)
    assert.equal(
      createHash("sha256")
        .update(readFileSync(new URL(name, source)))
        .digest("hex"),
      sum,
      name,
    );
});
