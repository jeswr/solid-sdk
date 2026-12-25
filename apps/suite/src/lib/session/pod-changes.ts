// AUTHORED-BY Claude Opus 5.6
/**
 * Counts what may have changed a pod: a write an app of this tab sent through its session, once it
 * has ended, and each notice of a change made elsewhere. The account's own transport in the shell
 * (Settings > Groups, say) is not counted.
 */
let changes = 0;

export function noteChange(): void {
  changes++;
}

/** Another number than before when something may have changed since (see `createWacView`). */
export const changesSoFar = (): number => changes;
