// AUTHORED-BY Claude Opus 5.6
export interface Sent {
  start: number;
  end?: number;
  request: string;
}
/** The longest run of requests in which each started only after the one before had ended. */
export function longestChain(sent: readonly Sent[]): string[] {
  const chains: string[][] = [];
  sent.forEach((request, index) => {
    let before: string[] = [];
    for (let earlier = 0; earlier < index; earlier++) {
      const { end } = sent[earlier] as Sent;
      const chain = chains[earlier] as string[];
      if (end !== undefined && end <= request.start && chain.length > before.length) before = chain;
    }
    chains.push([...before, request.request]);
  });
  return chains.reduce((longest, chain) => (chain.length > longest.length ? chain : longest), []);
}
