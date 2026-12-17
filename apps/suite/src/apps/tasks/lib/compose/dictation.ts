// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
export interface LocalRecognizer {
  processLocally: boolean;
  lang: string;
  onresult:
    | ((event: { results: ArrayLike<{ isFinal: boolean; 0?: { transcript: string } }> }) => void)
    | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

interface RecognitionConstructor {
  new (): LocalRecognizer;
  available?(options: { langs: string[]; processLocally: true }): Promise<string>;
}

export interface SpeechWindow {
  SpeechRecognition?: RecognitionConstructor;
  webkitSpeechRecognition?: RecognitionConstructor;
}

function recognition(browser: SpeechWindow) {
  const Recognition = browser.SpeechRecognition ?? browser.webkitSpeechRecognition;
  return Recognition?.available && "processLocally" in Recognition.prototype
    ? Recognition
    : undefined;
}

/**
 * Whether the browser has an on-device recogniser at all, without probing it: the language
 * probe (`available`) runs only once the user starts dictation (sst-2a99), because it can
 * crash some headless browsers on mount.
 */
export function dictationSupported(browser: SpeechWindow): boolean {
  return recognition(browser) !== undefined;
}

/** Only dictate when the browser can transcribe this language on the device. */
export async function localDictation(browser: SpeechWindow, lang: string) {
  const Recognition = recognition(browser);
  if (!Recognition?.available) return;
  try {
    if ((await Recognition.available({ langs: [lang], processLocally: true })) !== "available")
      return;
    return () => {
      const recognition = new Recognition();
      recognition.lang = lang;
      recognition.processLocally = true;
      return recognition;
    };
  } catch {
    // Browser policy can deny the availability check.
    return;
  }
}
