// AUTHORED-BY Claude Opus 5.6
/**
 * What one open page says to the others: who it is, where the person is, and what they may not have
 * yet. Whatever is read here was written by someone else, so nothing in it is taken on trust. The
 * address of a person is only an identifier: it is never fetched.
 */

/** Anything longer is not read to its end. */
export const MOST_MESSAGE_BYTES = 256 * 1024;
const MOST_STATE_CHARACTERS = 8 * 1024;
export const MOST_DATA_BYTES = 128 * 1024;
const LONGEST_ADDRESS = 2048;
const LONGEST_NAME = 80;
/** The bounds of what a page may promise about its next word, so that nobody stays for ever. */
export const [SHORTEST_SILENCE_MS, LONGEST_SILENCE_MS] = [5_000, 30_000];

export interface LivePerson {
  readonly webId: string;
  readonly name: string;
}

export interface LiveMessage extends LivePerson {
  /** Grows with everything this page says. */
  readonly turn: number;
  /** The longest this page stays silent while it is open. */
  readonly within: number;
  /** For the app: a cursor, a selection, a tool. */
  readonly state: Readonly<Record<string, unknown>>;
  /** For the app: a change that is still on its way to where it is saved. */
  readonly data?: Uint8Array;
}

const toText = (bytes: Uint8Array): string => {
  let text = "";
  // In parts: a call takes only so many arguments.
  for (let start = 0; start < bytes.length; start += 8192)
    text += String.fromCharCode(...bytes.subarray(start, start + 8192));
  return btoa(text);
};

/** Too much to say is left out: the others get it from where it is saved. */
export function writeMessage({ data, state, ...message }: LiveMessage): string {
  return JSON.stringify({
    live: 1,
    ...message,
    state: JSON.stringify(state).length > MOST_STATE_CHARACTERS ? {} : state,
    ...(data && data.length <= MOST_DATA_BYTES && { data: toText(data) }),
  });
}

/** One line of plain words: no line breaks, and no characters that turn the text around it. */
function plainName(value: unknown): string {
  if (typeof value !== "string") return "";
  const words = value
    .slice(0, 1000)
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Co}\p{Cs}]+/gu, " ")
    .replace(/\s+/gu, " ")
    .trim();
  return Array.from(words).slice(0, LONGEST_NAME).join("");
}

/** Undefined for anything that is not a message of this kind. */
export function readMessage(text: string): LiveMessage | undefined {
  if (text.length > MOST_MESSAGE_BYTES) return undefined;
  try {
    const { live, webId, name, turn, within, state, data } = JSON.parse(text);
    const shown = plainName(name);
    if (
      live !== 1 ||
      typeof webId !== "string" ||
      webId.length > LONGEST_ADDRESS ||
      !/^https?:$/.test(new URL(webId).protocol) ||
      !shown ||
      !Number.isSafeInteger(turn) ||
      turn < 1 ||
      typeof within !== "number" ||
      typeof state !== "object" ||
      state === null ||
      Array.isArray(state) ||
      JSON.stringify(state).length > MOST_STATE_CHARACTERS
    )
      return undefined;
    const bytes =
      typeof data === "string" ? Uint8Array.from(atob(data), (c) => c.charCodeAt(0)) : undefined;
    if (bytes && bytes.length > MOST_DATA_BYTES) return undefined;
    return {
      webId,
      name: shown,
      turn,
      within: Math.min(LONGEST_SILENCE_MS, Math.max(SHORTEST_SILENCE_MS, within)),
      state,
      ...(bytes && { data: bytes }),
    };
  } catch {
    return undefined;
  }
}
