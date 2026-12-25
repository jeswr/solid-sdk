// AUTHORED-BY Claude Opus 5.6
/**
 * What goes to the Chrome Web Store and Microsoft Edge Add-ons: which built files are packed, how
 * the zip is written, and what a package has to pass. Limits were read from the stores' own
 * pages on 24 December 2026 (docs/store-listing/submit.md links them).
 */
import { crc32, deflateRawSync } from 'node:zlib';

export const STORES = ['chrome', 'edge'] as const;
export type Store = (typeof STORES)[number];
/** Package paths, with `/` between folders, and their contents. */
export type Files = ReadonlyMap<string, Buffer>;

/** Adding to either list is a decision: justify it in permission-justifications.md first. */
export const APPROVED_PERMISSIONS = [
  'alarms',
  'contextMenus',
  'identity',
  'scripting',
  'sidePanel',
  'storage',
];
export const APPROVED_HOSTS = ['<all_urls>'];
/** Files the worker asks for by name, which no manifest or page mentions. */
const NAMED_IN_CODE = [
  'consent/consent.html',
  'content/formfill.js',
  'formfill/preview.html',
  'inject/fetch-patch.js',
  'login/confirm.html',
  'save/save.html',
];
/** Keys that would let other sites or extensions in, or that a store sets itself. */
const REFUSED_KEYS = [
  'content_security_policy',
  'externally_connectable',
  'key',
  'nacl_modules',
  'oauth2',
  'optional_host_permissions',
  'optional_permissions',
  'sandbox',
  'update_url',
  'web_accessible_resources',
];
const ICON_SIZES = [16, 32, 48, 128];
/** Far below either store's limit: a jump past it means something was bundled by mistake. */
export const MAX_PACKAGE_BYTES = 1024 * 1024;

type Manifest = Record<string, unknown> & {
  name?: string;
  description?: string;
  version?: string;
  permissions?: string[];
  host_permissions?: string[];
  icons?: Record<string, string>;
};

const text = (files: Files, name: string): string => files.get(name)?.toString('utf8') ?? '';

/**
 * The built files as they are packed. Source maps stay behind, and so do the pinned public key
 * and the document made from it: each store gives the extension an identity of its own.
 */
export function storeFiles(built: Files): Map<string, Buffer> {
  const packed = new Map<string, Buffer>();
  for (const [name, bytes] of built) {
    if (name.endsWith('.map') || name === 'clientid.jsonld') continue;
    if (name === 'manifest.json') {
      const { key: _pinned, ...manifest } = JSON.parse(bytes.toString('utf8'));
      packed.set(name, Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`));
    } else if (/\.(js|css)$/.test(name)) {
      const source = bytes
        .toString('utf8')
        .replace(/\n?(\/\/# sourceMappingURL=\S+|\/\*# sourceMappingURL=\S+ ?\*\/)\s*$/, '\n');
      packed.set(name, Buffer.from(source));
    } else packed.set(name, bytes);
  }
  return packed;
}

/** A zip that depends only on the names and contents of the files: sorted, undated, one mode. */
export function zip(files: Files): Buffer {
  const local: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const [name, bytes] of [...files].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const path = Buffer.from(name, 'utf8');
    const packed = deflateRawSync(bytes, { level: 9 });
    const common = Buffer.alloc(26);
    common.writeUInt16LE(20, 0); // Version needed: 2.0.
    common.writeUInt16LE(0x0800, 2); // Names are UTF-8.
    common.writeUInt16LE(8, 4); // Deflate.
    common.writeUInt16LE(0, 6); // Midnight,
    common.writeUInt16LE(0x0021, 8); // 1 January 1980: the earliest date a zip can hold.
    common.writeUInt32LE(crc32(bytes), 10);
    common.writeUInt32LE(packed.length, 14);
    common.writeUInt32LE(bytes.length, 18);
    common.writeUInt16LE(path.length, 22);
    const entry = Buffer.concat([Buffer.from('PK\x03\x04', 'latin1'), common, path, packed]);
    const rest = Buffer.alloc(14);
    rest.writeUInt32LE((0o100644 << 16) >>> 0, 6); // An ordinary file, readable by everyone.
    rest.writeUInt32LE(offset, 10);
    const madeBy = Buffer.from([20, 3]); // 2.0, Unix.
    central.push(Buffer.from('PK\x01\x02', 'latin1'), madeBy, common, rest, path);
    local.push(entry);
    offset += entry.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.write('PK\x05\x06', 'latin1');
  end.writeUInt16LE(files.size, 8);
  end.writeUInt16LE(files.size, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, directory, end]);
}

/** The headings of permission-justifications.md that name a permission, with their text. */
function justified(document: string): Map<string, string> {
  const found = new Map<string, string>();
  for (const section of document.split(/^## /m).slice(1)) {
    const heading = /^(?:Permission|Host permission): `([^`]+)`\s*\n/.exec(section);
    if (heading) found.set(heading[1], section.slice(heading[0].length).trim());
  }
  return found;
}

const same = (a: readonly string[], b: readonly string[]): boolean =>
  JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());

/** Why this package must not be sent, one line each. An empty list means it can be. */
export function problems(
  files: Files,
  { justifications, version }: { readonly justifications: string; readonly version: string },
): string[] {
  const found: string[] = [];
  const check = (passes: boolean, problem: string): void => {
    if (!passes) found.push(problem);
  };
  let manifest: Manifest;
  try {
    manifest = JSON.parse(text(files, 'manifest.json'));
  } catch {
    return ['manifest.json is missing or is not JSON'];
  }

  const { name = '', description = '', permissions = [], host_permissions: hosts = [] } = manifest;
  check(manifest.manifest_version === 3, 'manifest_version is not 3');
  check(name.length > 0 && name.length <= 75, 'the name must have 1 to 75 characters');
  check(
    description.length > 0 && description.length <= 132,
    `the description has ${description.length} characters; the limit is 132`,
  );
  // Edge refuses a listing that names another browser.
  check(!/chrome|chromium|google|firefox/i.test(name + description), 'the listing names a browser');
  // Earlier browsers let content scripts read the stored access decisions.
  check(Number(manifest.minimum_chrome_version) >= 140, 'browsers before version 140 are let in');
  check(manifest.version === version, 'the manifest and package.json have different versions');
  check(
    /^\d{1,5}(\.\d{1,5}){0,3}$/.test(version) &&
      version.split('.').every((part) => Number(part) <= 65_535 && String(Number(part)) === part),
    `${version} is not a version a store accepts`,
  );
  for (const key of REFUSED_KEYS) check(!(key in manifest), `the manifest has "${key}"`);

  check(same(permissions, APPROVED_PERMISSIONS), 'the permissions are not the approved ones');
  check(same(hosts, APPROVED_HOSTS), 'the host permissions are not the approved ones');
  const reasons = justified(justifications);
  for (const permission of [...permissions, ...hosts])
    check((reasons.get(permission)?.length ?? 0) >= 80, `${permission} is not justified`);
  for (const permission of reasons.keys())
    check([...permissions, ...hosts].includes(permission), `${permission} is justified, not asked`);

  const named = new Set<string>(NAMED_IN_CODE);
  const collect = (value: unknown): void => {
    if (typeof value === 'string') {
      if (/^[\w./-]+\.(js|html|png|css|json)$/.test(value)) named.add(value);
    } else if (value && typeof value === 'object') Object.values(value).forEach(collect);
  };
  collect(manifest);

  for (const size of ICON_SIZES) {
    const icon = files.get(manifest.icons?.[size] ?? '');
    const png = icon?.subarray(1, 4).toString('latin1') === 'PNG';
    check(
      !!icon && png && icon.readUInt32BE(16) === size && icon.readUInt32BE(20) === size,
      `there is no ${size} by ${size} PNG icon`,
    );
  }

  for (const [path, bytes] of files) {
    check(
      /^[\w-]+(\/[\w.-]+)*\.(js|css|html|png|json|woff2|txt)$/.test(path) &&
        !/(^|\/)(test|e2e|fixtures?)/i.test(path),
      `${path} should not be in the package`,
    );
    if (!/\.(js|css|html|json)$/.test(path)) continue;
    const source = bytes.toString('utf8');
    check(!source.includes('sourceMappingURL='), `${path} points to a source map`);
    check(!/-----BEGIN [A-Z ]*PRIVATE KEY/.test(source), `${path} holds a private key`);
    // The bare word is allowed: it is how the address rules recognise this computer.
    check(
      !/https?:\/\/(localhost|127\.|0\.0\.0\.0|\[::1\]|192\.168\.|10\.\d)/i.test(source),
      `${path} names a development server`,
    );
    if (path.endsWith('.js')) {
      check(
        !/(^|[^\w$.])(eval|importScripts)\s*\(|\bnew\s+Function\b|[^\w$.]Function\s*\(\s*["'`]/.test(
          source,
        ),
        `${path} turns text into code`,
      );
      check(!/\bimport\s*\(\s*["'`]?https?:/.test(source), `${path} imports from the network`);
      check(!/createElement\(\s*["'`]script["'`]\s*\)/.test(source), `${path} adds a script`);
      check(!source.includes('Lit is in dev mode'), `${path} is a development build`);
    }
    if (path.endsWith('.html')) {
      const page = source.replace(/<!--[\s\S]*?-->/g, '');
      check(!/\son\w+\s*=/i.test(page), `${path} has an inline handler`);
      for (const [, attributes, body] of page.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi))
        check(/\ssrc=/.test(attributes) && !body.trim(), `${path} has an inline script`);
      // The production build leaves out the quotes that HTML doesn't need.
      for (const [, tag, quoted = '', bare] of page.matchAll(
        /<(script|link|img|iframe)\b[^>]*?\s(?:src|href)=(?:["']([^"']*)["']|([^\s"'>]+))/gi,
      )) {
        const reference = bare ?? quoted;
        if (/^(https?:)?\/\//i.test(reference))
          found.push(`${path} loads a ${tag} from the network`);
        else named.add(new URL(reference, `file:///${path}`).pathname.slice(1));
      }
    }
    if (path.endsWith('.css')) {
      for (const [, reference] of source.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/g)) {
        if (reference.startsWith('data:')) continue;
        if (/^(https?:)?\/\//i.test(reference)) found.push(`${path} loads from the network`);
        else named.add(new URL(reference, `file:///${path}`).pathname.slice(1));
      }
    }
  }
  for (const path of named) check(files.has(path), `${path} is used but is not in the package`);
  check(
    zip(files).length <= MAX_PACKAGE_BYTES,
    `the package is larger than ${MAX_PACKAGE_BYTES / 1024} KB`,
  );
  return found;
}
