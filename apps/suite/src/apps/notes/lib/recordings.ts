// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
/**
 * Recordings in a note. In the note's HTML one is an image whose file is a sound:
 *
 *   <img src="https://pod.example/notes/media/<id>.webm" alt="Voice note (0:12)">
 *
 * A version of Notes that knows nothing of recordings shows the words of `alt` in its place, keeps
 * it when the note is saved, shares its file with the note, and never offers the file for
 * deletion. It would do none of the last two for a link or an `<audio>` element.
 */
import { readCappedBlob } from "../../docs/lib/editor/capped-read";

/** The ending a recording is stored under, by what browsers record. */
const ENDINGS = new Map([
  ["audio/webm", "webm"],
  ["audio/mp4", "m4a"],
  ["audio/ogg", "ogg"],
]);
const ADDRESS = /\/notes\/media\/[^/?#]+\.(?:webm|m4a|ogg)$/i;
/** What a server may call the file. Some go by the ending alone and say video. */
const SOUND =
  /^(?:audio\/(?:x-)?(?:webm|mp4|m4a|ogg|opus)|video\/(?:webm|mp4|ogg)|application\/ogg)$/;
/** More than the recorder ever makes. */
export const MAX_RECORDING_BYTES = 25 * 1024 * 1024;

/** Whether a picture's address, one that `noteImageSource` accepts, is that of a recording. */
export const isRecording = (src: string) => ADDRESS.test(src);

/** Time shown on a recording and the equivalent for a screen reader. */
const units = (duration: number) => {
  const seconds = Math.max(0, Math.floor(duration));
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60] as const;
};
export function clock(duration: number): string {
  const [hours, minutes, seconds] = units(duration);
  const pair = (value: number) => String(value).padStart(2, "0");
  return `${hours ? `${hours}:${pair(minutes)}` : minutes}:${pair(seconds)}`;
}
export const spokenLength = (duration: number) =>
  units(duration)
    .flatMap((n, i) => (n ? [`${n} ${["hour", "minute", "second"][i]}${n === 1 ? "" : "s"}`] : []))
    .join(" ") || "0 seconds";

export const DEFAULT_NAME = "Voice note";
/** What stands in the note for a recording: its name, and its length in seconds. */
export const recordingLabel = (name: string, seconds?: number) => {
  const words = name.replace(/\s+/g, " ").trim() || DEFAULT_NAME;
  return seconds === undefined ? words : `${words} (${clock(seconds)})`;
};
/** The name and length in a label; the length is missing where somebody rewrote the words. */
export function readLabel(label: string): { name: string; seconds?: number } {
  const words = label.trim();
  const match = /\((\d{1,4}(?::[0-5]\d){1,2})\)$/.exec(words);
  const name = words.slice(0, match?.index).trim() || DEFAULT_NAME;
  if (!match) return { name };
  const seconds = (match[1] as string).split(":").reduce((sum, part) => sum * 60 + Number(part), 0);
  return { name, seconds };
}

const essence = (type: string | null) => type?.split(";")[0]?.trim().toLowerCase() ?? "";

/** Stores a recording as a new file of the owner's, beside the pictures of notes. */
export async function uploadRecording(file: Blob, container: string, http: typeof fetch) {
  const type = essence(file.type);
  const ending = ENDINGS.get(type);
  if (!ending || !file.size || file.size > MAX_RECORDING_BYTES) throw new Error("Not a recording");
  const src = `${container}${crypto.randomUUID()}.${ending}`;
  const { ok, status } = await http(src, {
    method: "PUT",
    redirect: "error",
    headers: { "content-type": type, "if-none-match": "*" },
    body: file,
  });
  if (!ok) throw Object.assign(new Error("Upload failed"), { status });
  return src;
}

/** The bytes to play, or why there are none. Rejects when the pod gives no useful answer. */
export async function readRecording(
  src: string,
  http: typeof fetch,
  signal: AbortSignal,
): Promise<Blob | "gone" | "not-sound"> {
  const response = await http(src, { signal, redirect: "error" });
  const type = essence(response.headers.get("content-type"));
  const sound = SOUND.test(type);
  if (!response.ok || !sound) {
    void response.body?.cancel().catch(() => {});
    if (response.status === 404 || response.status === 410) return "gone";
    if (response.ok) return "not-sound";
    throw Object.assign(new Error("Recording unavailable"), { status: response.status });
  }
  return new Blob([await readCappedBlob(response, MAX_RECORDING_BYTES)], { type });
}
