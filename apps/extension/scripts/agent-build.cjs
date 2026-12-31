// AUTHORED-BY Claude Opus 5.6
/**
 * What `pnpm run build:agent` changes in the copied files: the permissions, the section and the
 * styles of "Share this sign-in with my agent". The build for the stores has none of them, and
 * scripts/store-package.ts refuses a package that does.
 */
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');

const read = (name) => readFileSync(resolve(__dirname, '../src/popup', name), 'utf8');

const manifest = (source) => {
  const base = JSON.parse(source.toString());
  return `${JSON.stringify(
    {
      ...base,
      permissions: [...base.permissions, 'nativeMessaging'],
      optional_permissions: ['cookies'],
    },
    null,
    2,
  )}\n`;
};

const popup = (source) => {
  const page = source.toString();
  const parts = page.split('</main>');
  if (parts.length !== 2) throw new Error('popup.html must have exactly one </main>');
  return parts.join(`${read('agent-notices.html')}${read('agent-sign-in.html')}</main>`);
};

const styles = (source) => `${source.toString()}\n${read('agent-sign-in.css')}`;

module.exports = { manifest, popup, styles };
