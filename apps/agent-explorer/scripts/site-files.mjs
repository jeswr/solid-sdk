// AUTHORED-BY Codex GPT-6
// Report actual UTF-8/on-disk sizes of the files that will be published.
import { lstatSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

/** The matrices of the documents. The directory also holds files of other kinds. */
export function readConformance(dir) {
  const stat = lstatSync(dir, { throwIfNoEntry: false });
  if (!stat) return [];
  if (!stat.isDirectory() || realpathSync(dir) !== dir) {
    throw new Error(`${dir}: expected a regular conformance directory`);
  }
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.json'))
    .map((entry) => entry.name)
    .sort()
    .map((file) => JSON.parse(readFileSync(join(dir, file), 'utf8')))
    .filter(({ schema }) => schema === 'agent-conformance/0.1');
}

export function siteFiles(root) {
  const files = [];
  function walk(dir) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else files.push({ file: relative(root, path), bytes: statSync(path).size });
    }
  }
  walk(root);
  return files;
}
export function printSizeReport(root) {
  const files = siteFiles(root);
  const total = files.reduce((sum, f) => sum + f.bytes, 0);
  const largest = files.reduce((a, b) => a.bytes >= b.bytes ? a : b, { file: '', bytes: 0 });
  console.log(`${root}: ${total} bytes (${(total / 1_000_000).toFixed(2)} MB), ${files.length} files; largest ${largest.file}: ${largest.bytes} bytes (${(largest.bytes / 1_000_000).toFixed(2)} MB)`);
  return { total, count: files.length, largest };
}
