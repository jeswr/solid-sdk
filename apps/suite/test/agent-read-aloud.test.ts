// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { afterEach, describe, expect, it, vi } from "vitest";
import { createReader, localVoice, pageReader, spokenPieces } from "@/apps/agent/lib/read-aloud";

const voice = (lang: string, localService = true, isDefault = false) =>
  ({ lang, localService, default: isDefault, name: lang }) as SpeechSynthesisVoice;

/** An engine that speaks when told to, and ends with an error when it is cancelled, as browsers do. */
function engine(voices: SpeechSynthesisVoice[] = [voice("en-GB")]) {
  const said: string[] = [];
  let current: SpeechSynthesisUtterance | undefined;
  const speech = {
    voices,
    said,
    onvoiceschanged: null as SpeechSynthesis["onvoiceschanged"],
    getVoices: () => speech.voices,
    speak: (one: SpeechSynthesisUtterance) => {
      said.push(one.text);
      current = one;
    },
    cancel: vi.fn(() => {
      const one = current;
      current = undefined;
      one?.onerror?.({ error: "canceled" } as SpeechSynthesisErrorEvent);
      one?.onend?.({} as SpeechSynthesisEvent);
    }),
    current: () => current as SpeechSynthesisUtterance,
    finish: () => current?.onend?.({} as SpeechSynthesisEvent),
    change: () => (speech.onvoiceschanged as unknown as () => void)(),
  };
  return speech;
}
const utter = (text: string) => ({ text }) as SpeechSynthesisUtterance;
const setup = (speech = engine()) => {
  const reader = createReader(speech, utter, () => "en-GB");
  const changed = vi.fn();
  const failed = vi.fn();
  return { speech, reader, changed, failed, leave: reader.subscribe(changed) };
};
afterEach(() => vi.unstubAllGlobals());

describe("the voice", () => {
  it("is never one that sends the words away", () => {
    expect(localVoice([voice("en-GB", false, true)], "en-GB")).toBeUndefined();
    expect(localVoice([voice("en-GB", false), voice("de-DE")], "en-GB")?.lang).toBe("de-DE");
  });
  it("speaks the owner's language as closely as it can", () => {
    const voices = [voice("de-DE", true, true), voice("en-US"), voice("en_GB")];
    expect(localVoice(voices, "en-GB")?.lang).toBe("en_GB");
    expect(localVoice(voices, "en-AU")?.lang).toBe("en-US");
    expect(localVoice(voices, "fr")?.lang).toBe("de-DE");
    const preferred = voice("en-US", true, true);
    expect(localVoice([...voices, preferred], "en-US")).toBe(preferred);
  });
});

it("says sentences one by one, without the marks of a list", () => {
  expect(spokenPieces("You have two. One is today!\n\n- Tea with Bob\n* —\n# Notes")).toEqual([
    "You have two.",
    "One is today!",
    "Tea with Bob",
    "Notes",
  ]);
  const long = spokenPieces(`${"word ".repeat(60)}\n${"x".repeat(250)}`);
  expect(long.map((piece) => piece.length)).toEqual([199, 99, 200, 50]);
  expect(long.slice(0, 2).join(" ")).toBe("word ".repeat(60).trim());
  const together = `${"a".repeat(199)}🌿more`;
  const spoken = spokenPieces(together);
  expect(spoken.join("")).toBe(together);
  expect(spoken.every((piece) => piece.length <= 200 && piece.isWellFormed())).toBe(true);
});

describe("reading", () => {
  it("goes through the message and then ends", () => {
    const { speech, reader, changed, failed, leave } = setup();
    reader.toggle("a", "One. Two.", failed);
    expect(reader.get()).toEqual({ available: true, message: "a" });
    expect(speech.current()).toMatchObject({ lang: "en-GB", voice: speech.voices[0] });
    speech.finish();
    speech.finish();
    expect(speech.said).toEqual(["One.", "Two."]);
    expect(reader.get()).toEqual({ available: true });
    expect(changed).toHaveBeenCalledTimes(2);
    leave();
    reader.toggle("a", "One.", failed);
    expect(changed).toHaveBeenCalledTimes(2);
    expect(failed).not.toHaveBeenCalled();
  });
  it("stops when asked again, and gives way to another message", () => {
    const { speech, reader, failed } = setup();
    reader.toggle("a", "One. Two.", failed);
    reader.toggle("a", "One. Two.", failed);
    expect(reader.get().message).toBeUndefined();
    reader.toggle("a", "One. Two.", failed);
    reader.toggle("b", "Three.", failed);
    expect(reader.get().message).toBe("b");
    expect(speech.said).toEqual(["One.", "One.", "Three."]);
    reader.stop("a");
    expect(reader.get().message).toBe("b");
    reader.stop("b");
    expect(reader.get().message).toBeUndefined();
    // Being stopped is not a failure.
    expect(failed).not.toHaveBeenCalled();
  });
  it("says when the device can't go on", () => {
    const { speech, reader, failed } = setup();
    reader.toggle("a", "One. Two.", failed);
    speech.current().onerror?.({ error: "synthesis-failed" } as SpeechSynthesisErrorEvent);
    expect(failed).toHaveBeenCalledOnce();
    expect(reader.get()).toEqual({ available: true });
    expect(speech.said).toEqual(["One."]);
  });
  it("waits for a voice of the device", () => {
    const { speech, reader, changed, failed } = setup(engine([voice("en-GB", false)]));
    expect(reader.get().available).toBe(false);
    reader.toggle("a", "One.", failed);
    expect(speech.said).toEqual([]);
    speech.change();
    expect(changed).not.toHaveBeenCalled();
    speech.voices = [voice("en-GB")];
    speech.change();
    expect(reader.get().available).toBe(true);
    expect(changed).toHaveBeenCalledOnce();
  });
  it("stops when the only local voice disappears while speaking", () => {
    const { speech, reader, failed } = setup();
    reader.toggle("a", "One. Two.", failed);
    speech.voices = [voice("en-GB", false)];
    speech.change();
    speech.finish();
    expect(speech.said).toEqual(["One."]);
    expect(speech.cancel).toHaveBeenCalledOnce();
    expect(reader.get()).toEqual({ available: false });
  });
  it("rechecks before every sentence and recovers from a device failure", () => {
    const { speech, reader, failed } = setup();
    reader.toggle("a", "One. Two.", failed);
    speech.voices = [];
    speech.finish();
    expect(speech.said).toEqual(["One."]);
    expect(reader.get()).toEqual({ available: false });
    speech.voices = [voice("en-GB")];
    speech.change();
    speech.speak = () => {
      throw new Error("audio stopped");
    };
    reader.toggle("b", "Three.", failed);
    expect(reader.get()).toEqual({ available: true });
    expect(failed).toHaveBeenCalledOnce();
  });
});

it("is one for the page, and stops when the page is left", () => {
  const silent = pageReader();
  const nothing = vi.fn();
  silent.subscribe(nothing)();
  silent.toggle("a", "One.", nothing);
  silent.stop("a");
  expect(silent.get()).toEqual({ available: false });
  expect(nothing).not.toHaveBeenCalled();

  const speech = engine();
  const page = new EventTarget();
  vi.stubGlobal("speechSynthesis", speech);
  vi.stubGlobal(
    "SpeechSynthesisUtterance",
    class {
      constructor(readonly text: string) {}
    },
  );
  vi.stubGlobal("addEventListener", page.addEventListener.bind(page));
  const reader = pageReader();
  expect(pageReader()).toBe(reader);
  page.dispatchEvent(new Event("pagehide"));
  expect(speech.cancel).not.toHaveBeenCalled();
  reader.toggle("a", "One.", nothing);
  expect(speech.said).toEqual(["One."]);
  page.dispatchEvent(new Event("pagehide"));
  expect(speech.cancel).toHaveBeenCalledOnce();
  expect(reader.get().message).toBeUndefined();
});
