// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { ConformanceGap } from "./harness.js";

/** Bound an observation, including waits on silent channels. Always release the deadline. */
export async function within<T>(promise: Promise<T>, ms: number, reason: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new ConformanceGap(reason)), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
