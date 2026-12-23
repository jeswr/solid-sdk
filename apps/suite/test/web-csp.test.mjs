// AUTHORED-BY Claude Opus 5.6
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { addWebCsp, checkWebCsp, writeWebCsp } from "../scripts/web-csp.mjs";

afterEach(() => vi.restoreAllMocks());
const inline = 'self.__next_f.push([1,"Page data"]);';
const page = `<!DOCTYPE html><html lang="en"><head><script src="/_next/static/chunk.js" async=""></script></head><body><script>${inline}</script><script>${inline}</script></body></html>`;
const hashed = (body) => `'sha256-${createHash("sha256").update(body).digest("base64")}'`;

it("allows the app's own script files and each page's own inline scripts, and no others", () => {
  const result = addWebCsp(page);
  const policy = /<meta http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(result)?.[1];
  expect(policy).toBe(
    `script-src 'self' 'wasm-unsafe-eval' ${hashed(inline)}; script-src-attr 'none'`,
  );
  expect(result.indexOf("Content-Security-Policy")).toBeLessThan(result.indexOf("<script"));
  expect(result.replace(/<meta [^>]+>/, "")).toBe(page);
});

it("stops the build when a page cannot carry the policy", () => {
  expect(() => addWebCsp(addWebCsp(page))).toThrow("already exists");
  expect(() => addWebCsp("<html></html>")).toThrow("Missing HTML head");
  expect(() => addWebCsp("<head></head><script>open()")).toThrow("Unparseable script");
});

it("covers every prerendered page, and the build check refuses one without the policy", async () => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  const directory = await mkdtemp(join(tmpdir(), "web-csp-"));
  try {
    await expect(writeWebCsp(directory)).rejects.toThrow("No prerendered pages");
    await expect(checkWebCsp(directory)).rejects.toThrow("No prerendered pages");
    await mkdir(join(directory, "docs"));
    await writeFile(join(directory, "home.html"), page);
    await writeFile(join(directory, "docs", "new.html"), page);
    await writeFile(join(directory, "home.rsc"), "data");
    await expect(checkWebCsp(directory)).rejects.toThrow("Page without a script policy");
    await writeWebCsp(directory);
    await checkWebCsp(directory);
    for (const path of ["home.html", "docs/new.html"])
      expect(await readFile(join(directory, path), "utf8")).toBe(addWebCsp(page));
    expect(await readFile(join(directory, "home.rsc"), "utf8")).toBe("data");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
