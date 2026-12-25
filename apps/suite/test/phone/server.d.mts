// AUTHORED-BY Claude Opus 5.6
export function startPod(): Promise<{
  account: { pod: string; webId: string; email: string; password: string };
  stop(): Promise<void>;
}>;
