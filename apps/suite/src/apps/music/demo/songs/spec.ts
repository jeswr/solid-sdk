// AUTHORED-BY Claude Opus 5.6
/**
 * A demo song is a recipe, not a recording: the demo pod keeps these few numbers as the file's
 * body, reports the size that the finished WAV will have, and the song is composed and rendered
 * in the browser when something reads the file. No audio ships with the app.
 */

/** One sound world per demo album: key, tempo, harmony and instruments (compose.ts). */
export const SONG_STYLES = [
  "horizon",
  "evening",
  "saltwater",
  "sunroom",
  "rain",
  "garden",
  "nocturne",
  "golden",
] as const;
export type SongStyle = (typeof SONG_STYLES)[number];

export interface DemoSong {
  readonly style: SongStyle;
  /** Decides everything the style leaves open, so a song always sounds the same. */
  readonly seed: number;
  /** Whole seconds: exactly how long the file plays. */
  readonly seconds: number;
}

export const SONG_RATE = 24_000;
export const SONG_CHANNELS = 2;
export const WAV_HEADER_BYTES = 44;
export const MIN_SONG_SECONDS = 80;
export const MAX_SONG_SECONDS = 210;

const PREFIX = "solid-suite-demo-song:";
const MAX_MARKER = 128;
const KEYS = ["style", "seed", "seconds"];

function valid(value: unknown): value is DemoSong {
  if (typeof value !== "object" || value === null) return false;
  const song = value as Record<string, unknown>;
  const { seed, seconds } = song;
  return (
    Object.keys(song).length === KEYS.length &&
    KEYS.every((key) => Object.hasOwn(song, key)) &&
    SONG_STYLES.some((style) => style === song.style) &&
    Number.isInteger(seed) &&
    (seed as number) >= 0 &&
    (seed as number) <= 0xffffffff &&
    Number.isInteger(seconds) &&
    (seconds as number) >= MIN_SONG_SECONDS &&
    (seconds as number) <= MAX_SONG_SECONDS
  );
}

/** The body to store in the demo pod for a song. */
export function songMarker(song: DemoSong): Uint8Array<ArrayBuffer> {
  const { style, seed, seconds } = song;
  if (!valid({ style, seed, seconds }))
    throw new TypeError("Demo songs need a known style, a seed and a length in whole seconds");
  return new TextEncoder().encode(
    PREFIX + JSON.stringify({ style, seed, seconds }),
  ) as Uint8Array<ArrayBuffer>;
}

/** The song a stored body stands for, or undefined for any other file. */
export function songOf(body: Uint8Array): DemoSong | undefined {
  if (body.byteLength > MAX_MARKER || body[0] !== PREFIX.charCodeAt(0)) return undefined;
  const text = new TextDecoder().decode(body);
  if (!text.startsWith(PREFIX)) return undefined;
  try {
    const value: unknown = JSON.parse(text.slice(PREFIX.length));
    return valid(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

export const songFrames = (song: DemoSong): number => song.seconds * SONG_RATE;
/** The finished file's size, known without composing anything. */
export const songBytes = (song: DemoSong): number =>
  WAV_HEADER_BYTES + songFrames(song) * SONG_CHANNELS * 2;
