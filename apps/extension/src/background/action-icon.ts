// AUTHORED-BY Claude Opus 4.8
import { setProfileBadge } from './badge';

/**
 * The pinned top-right toolbar identity: the `chrome.action` icon becomes the signed-in
 * WebID's avatar (the profile photo, or coloured initials), plus a status badge. Rendered
 * off-DOM with `OffscreenCanvas` (a service worker has no `document`), then handed to
 * `chrome.action.setIcon` as `ImageData`.
 *
 * Fail-soft: any failure (no canvas, an un-fetchable/cross-origin photo) falls back to
 * initials, and ultimately to the bundled default icon — the toolbar entry is never left
 * broken. The badge is a tiny dot indicating signed-in (green) / signed-out (cleared).
 */

// Keep the worker free of the UI entry point: importing Lit components requires
// HTMLElement and aborts worker startup before the profile message handlers register.
// Match solid-elements' initials fallback without importing its component registry.
function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

const SIZES = [16, 32, 48, 128] as const;

/** A deterministic accent colour derived from a string (stable per WebID). */
function colorFor(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  const hue = hash % 360;
  return `hsl(${hue} 62% 48%)`;
}

function drawInitials(size: number, name: string, seed: string): ImageData {
  const canvas = new OffscreenCanvas(size, size);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('No 2d context');
  ctx.fillStyle = colorFor(seed);
  // a filled rounded square
  const r = size * 0.22;
  ctx.beginPath();
  ctx.roundRect(0, 0, size, size, r);
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.font = `${Math.round(size * 0.46)}px sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(initials(name) || 'S', size / 2, size / 2 + size * 0.02);
  return ctx.getImageData(0, 0, size, size);
}

function drawPhoto(size: number, bitmap: ImageBitmap): ImageData {
  const canvas = new OffscreenCanvas(size, size);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('No 2d context');
  // circular crop
  ctx.save();
  ctx.beginPath();
  ctx.arc(size / 2, size / 2, size / 2, 0, Math.PI * 2);
  ctx.clip();
  // cover-fit
  const scale = Math.max(size / bitmap.width, size / bitmap.height);
  const w = bitmap.width * scale;
  const h = bitmap.height * scale;
  ctx.drawImage(bitmap, (size - w) / 2, (size - h) / 2, w, h);
  ctx.restore();
  return ctx.getImageData(0, 0, size, size);
}

async function photoIcons(url: string): Promise<Record<number, ImageData>> {
  const controller = new AbortController();
  const { signal } = controller;
  // Bitmap decoding itself isn't abortable. Bound the wait as well as the fetch, and
  // dispose of any bitmap that finishes decoding after we have switched to initials.
  const timer = setTimeout(() => controller.abort(), 5000);
  const deadline = new Promise<never>((_, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  });
  async function render(): Promise<Record<number, ImageData>> {
    const response = await fetch(url, { signal });
    if (!response.ok || signal.aborted) {
      void response.body?.cancel().catch(() => {});
      throw new Error('Photo unavailable');
    }
    const blob = await response.blob();
    signal.throwIfAborted();
    const bitmap = await createImageBitmap(blob);
    try {
      signal.throwIfAborted();
      return Object.fromEntries(SIZES.map((size) => [size, drawPhoto(size, bitmap)]));
    } finally {
      bitmap.close();
    }
  }
  try {
    return await Promise.race([render(), deadline]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Set the toolbar action icon to the signed-in user's avatar (photo → initials fallback)
 * and a green status dot. Best-effort: failures leave the previous/default icon intact.
 */
export async function setSignedInIcon(
  profile: {
    webId: string;
    name: string | null;
    photoUrl: string | null;
  },
  isCurrent: () => boolean,
): Promise<void> {
  const label = profile.name ?? profile.webId;
  let imageData = profile.photoUrl ? await photoIcons(profile.photoUrl).catch(() => null) : null;
  if (!imageData) {
    try {
      imageData = Object.fromEntries(
        SIZES.map((size) => [size, drawInitials(size, label, profile.webId)]),
      );
    } catch {
      // Canvas unavailable entirely — leave the default bundled icon.
      return;
    }
  }

  try {
    // Image preparation can outlive a default change. Recheck after every await
    // before mutating any part of the toolbar's captured identity.
    if (!isCurrent()) return;
    await chrome.action.setIcon({ imageData });
    if (!isCurrent()) return;
    await chrome.action.setBadgeBackgroundColor({ color: '#2e9e57' });
    if (!isCurrent()) return;
    await setProfileBadge(' ');
    if (!isCurrent()) return;
    await chrome.action.setTitle({ title: `Signed in as ${label}` });
  } catch {
    // ignore — icon update is cosmetic.
  }
}

/** Reset the action icon + badge to the signed-out (default) state. */
export async function setSignedOutIcon(isCurrent: () => boolean): Promise<void> {
  try {
    if (!isCurrent()) return;
    await chrome.action.setIcon({
      path: {
        16: 'icons/icon16.png',
        32: 'icons/icon32.png',
        48: 'icons/icon48.png',
        128: 'icons/icon128.png',
      },
    });
    if (!isCurrent()) return;
    await setProfileBadge('');
    if (!isCurrent()) return;
    await chrome.action.setTitle({ title: 'Sign in to Solid' });
  } catch {
    // ignore.
  }
}
