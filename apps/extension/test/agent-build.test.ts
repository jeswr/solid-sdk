// AUTHORED-BY Claude Opus 5.6
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { expect, it } from 'vitest';
import { problems, storeFiles } from '../scripts/store-package';

const load = createRequire(import.meta.url);
const configure = load('../webpack.config.cjs');
const agentBuild = load('../scripts/agent-build.cjs');
const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url));
const base = JSON.parse(read('src/manifest.json').toString());
const built = JSON.parse(agentBuild.manifest(read('src/manifest.json')));

it('adds native messaging and optional cookie access to the manifest, and nothing else', () => {
  expect(built).toEqual({
    ...base,
    permissions: [...base.permissions, 'nativeMessaging'],
    optional_permissions: ['cookies'],
  });
});

it('puts the section in the popup, inside its main content', () => {
  const page: string = agentBuild.popup(read('src/popup/popup.html'));
  expect(page.match(/id="agent-sign-in"/g)).toHaveLength(1);
  expect(page.match(/id="agent-notices"/g)).toHaveLength(1);
  expect(page.indexOf('id="agent-sign-in"')).toBeLessThan(page.indexOf('</main>'));
  expect(() => agentBuild.popup(Buffer.from('<body></body>'))).toThrow('exactly one </main>');
  expect(agentBuild.styles(read('src/popup/popup.css'))).toContain('#agent-sign-in');
});

it('leaves the feature out of the default build', () => {
  const normal = JSON.stringify(configure());
  expect(normal).not.toContain('agent-sign-in');
  expect(configure().output.path).toMatch(/dist$/);
  const agent = configure({ agent: true });
  expect(agent.entry['background/service-worker']).toContain('./src/background/agent-sign-in.ts');
  expect(agent.entry['popup/popup']).toContain('./src/popup/agent-sign-in.ts');
  expect(agent.output.path).toMatch(/dist-agent$/);
  for (const file of ['background/service-worker', 'popup/popup'])
    expect(read(`src/${file}.ts`).toString()).not.toMatch(/agent-(sign-in|vault|capture|notices)/);
});

it('is refused by the store package check', () => {
  const found = problems(
    storeFiles(new Map([['manifest.json', Buffer.from(JSON.stringify(built))]])),
    {
      version: base.version,
      justifications: read('docs/store-listing/permission-justifications.md').toString(),
    },
  ).join('\n');
  expect(found).toMatch(/not the approved ones/);
  expect(found).toMatch(/optional_permissions/);
});
