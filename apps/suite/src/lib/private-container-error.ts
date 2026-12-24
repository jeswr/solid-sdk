// AUTHORED-BY Claude Opus 5.6
/** Thrown when an app folder could not be proven owner-only. The message names no URL or policy. */
export class PrivateContainerError extends Error {
  constructor(app: string, message?: string) {
    super(
      message ??
        `Your pod could not confirm that your ${app} folder is private, so nothing was saved. Check its sharing in your pod.`,
    );
    this.name = "PrivateContainerError";
  }
}
