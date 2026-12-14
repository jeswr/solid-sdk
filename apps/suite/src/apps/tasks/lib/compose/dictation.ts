// AUTHORED-BY Codex GPT-6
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

/** Only offer dictation when the browser can transcribe this language on the device. */
export async function localDictation(browser: SpeechWindow, lang: string) {
  const Recognition = browser.SpeechRecognition ?? browser.webkitSpeechRecognition;
  if (!Recognition?.available || !("processLocally" in Recognition.prototype)) return;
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
