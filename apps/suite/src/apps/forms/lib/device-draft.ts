// AUTHORED-BY Claude Opus 5.6
import { deviceWritesEnded } from "@/lib/session/device-storage";
import type { Inputs } from "./answers";

/**
 * Answers being written, kept on this device until they are sent, so that a closed tab or a lost
 * connection costs nothing. `id` names the answer from its first keystroke: sending it again after
 * a lost reply sends the same answer, which the author then counts once.
 */
export interface AnswerDraft {
  id: string;
  inputs: Inputs;
}
const KEEP_MS = 14 * 86_400_000;
const MAX_CHARS = 200_000;
/** Also known to `src/lib/session/device-storage.ts`: sign-out counts them and offers Discard. */
const PREFIX = "forms:answers:";
const key = (person: string | undefined, shape: string) =>
  `${PREFIX}${person ?? "visitor"}:${shape}`;

/** Private browsing can refuse storage; a draft is then simply not kept. */
const attempt = <T>(work: () => T): T | undefined => {
  try {
    return work();
  } catch {
    return undefined;
  }
};
const texts = (value: unknown): value is string | string[] =>
  typeof value === "string" ||
  (Array.isArray(value) && value.every((item) => typeof item === "string"));

export function loadDraft(
  person: string | undefined,
  shape: string,
  now = Date.now(),
): AnswerDraft | undefined {
  return attempt(() => {
    const kept = JSON.parse(localStorage.getItem(key(person, shape)) ?? "null");
    if (!kept || typeof kept.id !== "string" || !/^[\w-]{1,64}$/.test(kept.id)) return undefined;
    if (!(typeof kept.at === "number" && now - kept.at < KEEP_MS)) {
      localStorage.removeItem(key(person, shape));
      return undefined;
    }
    const inputs = Object.entries(kept.inputs as object).filter(([, value]) => texts(value));
    return { id: kept.id, inputs: Object.fromEntries(inputs) as Inputs };
  });
}
export function keepDraft(
  person: string | undefined,
  shape: string,
  draft: AnswerDraft,
  now = Date.now(),
): void {
  if (person && deviceWritesEnded({ webId: person })) return;
  attempt(() => {
    const body = JSON.stringify({ ...draft, at: now });
    if (body.length <= MAX_CHARS) localStorage.setItem(key(person, shape), body);
  });
}
export function dropDraft(person: string | undefined, shape: string): void {
  attempt(() => localStorage.removeItem(key(person, shape)));
}
