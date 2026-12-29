// AUTHORED-BY Claude Opus 5.6
/**
 * The names an agent of this suite has in the owner's pod: the one it introduces itself with, and
 * its card. Any app can write the introduction, so whoever reads it accepts nothing else, and
 * never the owner's own WebID. The first is the name for a new agent.
 */
export function agentIdentities(workspace: string, ownerWebId?: string): string[] {
  return ["descriptors/agent.ttl#agent", "card#agent"]
    .map((name) => new URL(name, workspace).href)
    .filter((identity) => identity !== ownerWebId);
}
