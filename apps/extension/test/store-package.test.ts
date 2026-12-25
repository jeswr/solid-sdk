// AUTHORED-BY Claude Opus 5.6
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { type Files, problems, storeFiles, zip } from '../scripts/store-package';

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url));
const justifications = read('docs/store-listing/permission-justifications.md').toString();
const { version } = JSON.parse(read('package.json').toString());
const code = Buffer.from('chrome.runtime.id;\n//# sourceMappingURL=x.js.map\n');
const page = (name: string) =>
  Buffer.from(
    `<!DOCTYPE html><link rel="stylesheet" href="${name}.css"><script src="${name}.js"></script>`,
  );

/** The real manifest, icons and justifications around stand-in scripts and pages. */
function build(change: Record<string, string | Buffer | null> = {}): Files {
  const files = new Map<string, Buffer>([
    ['manifest.json', read('src/manifest.json')],
    ['clientid.jsonld', Buffer.from('{}')],
    ...[16, 32, 48, 128].map(
      (s) => [`icons/icon${s}.png`, read(`src/icons/icon${s}.png`)] as const,
    ),
    ...['background/service-worker', 'content/content-script', 'content/formfill'].map(
      (name) => [`${name}.js`, code] as const,
    ),
    ['content/content-script.js.map', Buffer.from('{}')],
    ['inject/inject.js', code],
    ['inject/fetch-patch.js', code],
  ]);
  for (const path of [
    'consent/consent',
    'formfill/preview',
    'login/confirm',
    'options/options',
    'popup/popup',
    'save/save',
    'sidepanel/sidepanel',
  ]) {
    files.set(`${path}.html`, page(path.split('/')[1]));
    files.set(`${path}.js`, code);
    files.set(`${path}.css`, Buffer.from('a{color:red}'));
  }
  for (const [name, value] of Object.entries(change)) {
    if (value === null) files.delete(name);
    else files.set(name, Buffer.from(value));
  }
  return files;
}
const judge = (change?: Record<string, string | Buffer | null>, listing = justifications) =>
  problems(storeFiles(build(change)), { justifications: listing, version });
const manifestWith = (change: object) => ({
  'manifest.json': JSON.stringify({
    ...JSON.parse(read('src/manifest.json').toString()),
    ...change,
  }),
});

it('accepts the manifest, icons and justifications as they are today', () => {
  expect(judge()).toEqual([]);
});

it('leaves out source maps, the pinned key and what is made from it', () => {
  const files = storeFiles(build());
  expect([...files.keys()].filter((name) => /map$|clientid/.test(name))).toEqual([]);
  expect(JSON.parse(files.get('manifest.json')!.toString()).key).toBeUndefined();
  expect(files.get('inject/inject.js')!.toString()).toBe('chrome.runtime.id;\n');
});

it.each([
  ['a long description', manifestWith({ description: 'x'.repeat(133) }), /133 characters/],
  ['another browser’s name', manifestWith({ name: 'Solid for Chrome' }), /names a browser/],
  ['a version of its own', manifestWith({ version: '9.9.9' }), /different versions/],
  ['a new permission', manifestWith({ permissions: ['tabs'] }), /not the approved ones/],
  ['a new host', manifestWith({ host_permissions: ['https://*/*'] }), /host permissions/],
  ['an optional permission', manifestWith({ optional_permissions: ['tabs'] }), /optional_perm/],
  ['a door for pages', manifestWith({ externally_connectable: {} }), /externally_connectable/],
  ['its own policy', manifestWith({ content_security_policy: {} }), /content_security_policy/],
  ['a missing script', { 'content/formfill.js': null }, /content\/formfill\.js is used/],
  ['a missing stylesheet', { 'popup/popup.css': null }, /popup\/popup\.css is used/],
  ['an icon of the wrong size', { 'icons/icon48.png': read('src/icons/icon32.png') }, /48 by 48/],
  ['a test page', { 'test-site/index.html': '<p>' }, /should not be in the package/],
  ['a dotfile', { '.env': 'TOKEN=1' }, /should not be in the package/],
  ['a development server', { 'popup/popup.js': 'fetch("http://localhost:3000/")' }, /development/],
  ['a private key', { 'popup/popup.js': '"-----BEGIN PRIVATE KEY-----"' }, /private key/],
  ['eval', { 'popup/popup.js': 'a=eval("1")' }, /text into code/],
  ['a function made from text', { 'popup/popup.js': 'new Function("return 1")' }, /text into code/],
  ['a remote import', { 'popup/popup.js': 'import("https://cdn.example/x.js")' }, /imports from/],
  ['an added script', { 'popup/popup.js': 'd.createElement("script")' }, /adds a script/],
  [
    'a remote script',
    { 'save/save.html': '<script src="https://cdn.example/x.js"></script>' },
    /script from the network/,
  ],
  [
    'an unquoted remote script',
    { 'save/save.html': '<script src=https://cdn.example/x.js></script>' },
    /from the network/,
  ],
  [
    'a missing unquoted file',
    { 'save/save.html': '<script src=gone.js></script>' },
    /save\/gone.js is used/,
  ],
  ['an inline script', { 'save/save.html': '<script>go()</script>' }, /inline script/],
  ['an inline handler', { 'save/save.html': '<p onclick="go()">' }, /inline handler/],
  ['a remote font', { 'save/save.css': '@import url("https://fonts.example/a.css")' }, /network/],
  ['too much', { 'popup/big.png': randomBytes(1_100_000) }, /larger than/],
])('refuses %s', (_what, change, problem) => {
  const found = judge(change as Record<string, string | Buffer | null>);
  expect(found.join('\n')).toMatch(problem as RegExp);
});

it('refuses a permission nobody has explained, and an explanation for one not asked for', () => {
  expect(judge({}, justifications.replace('## Permission: `alarms`', '## Alarms'))).toEqual([
    'alarms is not justified',
  ]);
  expect(judge({}, `${justifications}\n## Permission: \`tabs\`\n\nNot used.\n`)).toEqual([
    'tabs is justified, not asked',
  ]);
});

it('writes the same bytes whatever order the files come in, and unzip can read them', () => {
  const files = storeFiles(build({ 'popup/ünï.js': 'x' }));
  const bytes = zip(files);
  expect(zip(new Map([...files].reverse())).equals(bytes)).toBe(true);
  const folder = mkdtempSync(join(tmpdir(), 'store-package-'));
  try {
    writeFileSync(join(folder, 'package.zip'), bytes);
    const run = (...args: string[]) =>
      execFileSync('unzip', args, { cwd: folder, encoding: 'utf8' });
    expect(run('-t', 'package.zip')).toContain('No errors detected');
    run('-q', 'package.zip', '-d', 'out');
    for (const [name, content] of files)
      expect(readFileSync(join(folder, 'out', name)).equals(content)).toBe(true);
  } finally {
    rmSync(folder, { recursive: true });
  }
});

/** Bytes that don't compress. */
function randomBytes(length: number): Buffer {
  const bytes = Buffer.alloc(length);
  let state = 1;
  for (let index = 0; index < length; index++) {
    state = (state * 48_271) % 2_147_483_647;
    bytes[index] = state >> 8;
  }
  return bytes;
}
