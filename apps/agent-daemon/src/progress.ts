// AUTHORED-BY Claude Opus 5.6
import type { ConversationProgress } from "@jeswr/agent-model-gateway";
import type { PodWorkspace } from "./workspace.js";

/** The least time between two writes: often enough to read along, and light on the pod. */
export const PROGRESS_MS = 1000;

/**
 * Shows the owner what the agent is doing while an answer is on its way, in one small resource
 * that is written over and over and is empty in between. It only ever shows; nothing depends on
 * it, so a write that fails is left out. A stopped agent writes no more of it.
 */
export function createProgressWriter(o: {
  readonly workspace: Pick<PodWorkspace, "progress">;
  readonly running: () => Promise<boolean>;
}) {
  /** Empty what an answer that was cut short left behind. */
  const clear = () => o.workspace.progress().catch(() => {});
  return {
    clear,
    /** Follow the answer to one owner turn. Call `finish` once it is written, or given up. */
    follow(turn: string) {
      let latest: ConversationProgress | undefined;
      let timer: ReturnType<typeof setTimeout> | undefined;
      let writing: Promise<void> = Promise.resolve();
      let shown = false;
      let finished = false;
      const write = async () => {
        const progress = latest;
        latest = undefined;
        try {
          if (progress && !finished && (await o.running())) {
            shown = true;
            await o.workspace.progress({ turn, ...progress });
          }
        } catch {
          // The next one may arrive, and the answer itself does not wait for it.
        }
      };
      const schedule = (delay: number) => {
        timer = setTimeout(() => {
          writing = write().then(() => {
            timer = undefined;
            if (latest && !finished) schedule(PROGRESS_MS);
          });
        }, delay);
      };
      return {
        report(progress: ConversationProgress) {
          if (finished) return;
          latest = progress;
          if (timer === undefined) schedule(shown ? PROGRESS_MS : 0);
        },
        async finish() {
          finished = true;
          clearTimeout(timer);
          await writing;
          if (shown) await clear();
        },
      };
    },
  };
}
