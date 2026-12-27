// AUTHORED-BY Claude Opus 5.6
/**
 * Reads an answer aloud with a voice that is on this device. A browser may also offer voices that
 * send every word to its maker, and an answer is about the owner's pod, so those are never used.
 */
type Engine = Pick<SpeechSynthesis, "getVoices" | "speak" | "cancel" | "onvoiceschanged">;
type Voice = Pick<SpeechSynthesisVoice, "lang" | "localService" | "default">;

export interface Reading {
  /** There is a voice to read with. */
  available: boolean;
  /** The message that is being read. */
  message?: string | undefined;
}
export interface Reader {
  subscribe(changed: () => void): () => void;
  get(): Reading;
  /** Read a message, or stop when it is the one being read. Only one is read at a time. */
  toggle(message: string, text: string, failed: () => void): void;
  /** Stop, when it is this message that is read. */
  stop(message: string): void;
}

const tag = (lang: string) => lang.replaceAll("_", "-").toLowerCase();
const language = (lang: string) => tag(lang).split("-")[0];
/** The best voice on this device for a language such as "en-GB". */
export function localVoice<V extends Voice>(voices: readonly V[], wanted: string): V | undefined {
  const local = voices.filter((voice) => voice.localService);
  const speaks = local.filter(({ lang }) => language(lang) === language(wanted));
  const exact = speaks.filter(({ lang }) => tag(lang) === tag(wanted));
  for (const some of [exact, speaks, local]) {
    if (some.length) return some.find((voice) => voice.default) ?? some[0];
  }
  return undefined;
}

/** Engines stop in the middle of a long piece, so none is longer than this. */
const LONGEST = 200;
/** What is said one after the other: sentences, without the marks that make a list. */
export function spokenPieces(text: string): string[] {
  const sentences = new Intl.Segmenter(undefined, { granularity: "sentence" });
  const pieces: string[] = [];
  for (const line of text.split("\n")) {
    const words = line.replace(/^\s*(?:[-*•]|#{1,6})\s+/, "");
    for (const { segment } of sentences.segment(words)) {
      let rest = segment.trim();
      while (rest.length > LONGEST) {
        const space = rest.lastIndexOf(" ", LONGEST);
        let end = space > 0 ? space : LONGEST;
        // Two halves of one sign, an emoji for instance, stay together.
        if (/[\uD800-\uDBFF]/.test(rest.charAt(end - 1))) end--;
        pieces.push(rest.slice(0, end));
        rest = rest.slice(end).trim();
      }
      if (/[\p{L}\p{N}]/u.test(rest)) pieces.push(rest);
    }
  }
  return pieces;
}

const NO_VOICE: Reading = { available: false };
const SILENT: Reader = {
  subscribe: () => () => {},
  get: () => NO_VOICE,
  toggle: () => {},
  stop: () => {},
};
export function createReader(
  engine: Engine,
  utter: (text: string) => SpeechSynthesisUtterance,
  wanted: () => string,
): Reader {
  const listeners = new Set<() => void>();
  const find = () => localVoice(engine.getVoices(), wanted());
  let reading: Reading = { available: find() !== undefined };
  /** Held while it is spoken: some engines forget one that nothing else holds. */
  let spoken: SpeechSynthesisUtterance | undefined;
  const set = (next: Reading) => {
    reading = next;
    for (const changed of listeners) changed();
  };
  const end = () => {
    spoken = undefined;
    set({ available: reading.available });
  };
  // The list of voices often arrives after the page.
  engine.onvoiceschanged = () => {
    const available = find() !== undefined;
    if (available === reading.available) return;
    reading = { ...reading, available };
    // The voice that was reading may be the one that went.
    if (!available && reading.message !== undefined) halt();
    else set(reading);
  };
  const halt = () => {
    end();
    engine.cancel();
  };
  return {
    subscribe(changed) {
      listeners.add(changed);
      return () => listeners.delete(changed);
    },
    get: () => reading,
    toggle(message, text, failed) {
      const same = reading.message === message;
      if (reading.message !== undefined) halt();
      if (same || !find()) return;
      const pieces = spokenPieces(text);
      const next = () => {
        const piece = pieces.shift();
        if (piece === undefined) return end();
        // Looked for each time, so that no sentence goes to a voice that isn't on this device.
        const voice = find();
        if (!voice) {
          reading = { available: false };
          return halt();
        }
        const one = utter(piece);
        spoken = one;
        one.voice = voice;
        one.lang = voice.lang;
        one.onend = () => {
          if (spoken === one) next();
        };
        one.onerror = () => {
          // One that was stopped ends in an error too, and isn't the current one any more.
          if (spoken !== one) return;
          halt();
          failed();
        };
        try {
          engine.speak(one);
        } catch {
          halt();
          failed();
        }
      };
      set({ ...reading, message });
      next();
    },
    stop(message) {
      if (reading.message === message) halt();
    },
  };
}

let shared: Reader | undefined;
/** The one reader of this page, silent where the browser can't speak. */
export function pageReader(): Reader {
  if (typeof speechSynthesis === "undefined") return SILENT;
  if (!shared) {
    const reader = createReader(
      speechSynthesis,
      (text) => new SpeechSynthesisUtterance(text),
      () => navigator.language,
    );
    // Some browsers go on speaking after the page that asked for it is gone.
    addEventListener("pagehide", () => reader.stop(reader.get().message ?? ""));
    shared = reader;
  }
  return shared;
}
