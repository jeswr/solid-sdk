// AUTHORED-BY Claude Opus 5.6
/**
 * Pack the production build for the stores: `pnpm run package:store`. Writes one zip per store to
 * `store/` and prints its SHA-256, or says what is wrong and writes nothing. The same source and
 * Node.js version always give the same bytes.
 */
import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { problems, STORES, storeFiles, zip } from './store-package.ts';

const root = fileURLToPath(new URL('..', import.meta.url));
const dist = join(root, 'dist');
const output = join(root, 'store');
const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const built = new Map(
  readdirSync(dist, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => {
      const path = join(entry.parentPath, entry.name);
      return [relative(dist, path).split(sep).join('/'), readFileSync(path)] as const;
    }),
);
const files = storeFiles(built);
const found = problems(files, {
  version,
  justifications: readFileSync(
    join(root, 'docs/store-listing/permission-justifications.md'),
    'utf8',
  ),
});
if (found.length) {
  console.error(`The package can't be sent to a store:\n- ${found.join('\n- ')}`);
  process.exit(1);
}
rmSync(output, { recursive: true, force: true });
mkdirSync(output);
const bytes = zip(files);
const hash = createHash('sha256').update(bytes).digest('hex');
// Both stores take the same files today. Each has its own zip so that neither is sent by mistake.
for (const store of STORES) {
  const name = `solid-extension-${store}-${version}.zip`;
  writeFileSync(join(output, name), bytes);
  console.log(`store/${name}  ${files.size} files, ${Math.round(bytes.length / 1024)} KB  ${hash}`);
}
