// AUTHORED-BY Claude Opus 5.6
/**
 * Count what opening something costs on a real server: how many requests it sends, and how many
 * round trips pass one after another. Requests sent together share a round trip, so ten reads in
 * parallel cost one and ten in sequence cost ten, on any machine at any speed.
 */
export interface RoundTrips {
  readonly fetch: typeof globalThis.fetch;
  /** Requests sent so far, as "METHOD url", grouped by the round trip they shared. */
  readonly trips: readonly (readonly string[])[];
  readonly requests: number;
  reset(): void;
}

export function countRoundTrips(fetch: typeof globalThis.fetch): RoundTrips {
  let trips: string[][] = [];
  let waiting: Array<() => void> = [];
  const depart = async () => {
    // Let everything that can still be asked for in this round trip queue up first.
    for (let turn = 0; turn < 3; turn++) await new Promise((resolve) => setTimeout(resolve, 0));
    const batch = waiting;
    waiting = [];
    for (const send of batch) send();
  };
  return {
    fetch: async (input, init) => {
      const method = init?.method ?? (input instanceof Request ? input.method : "GET");
      const url = input instanceof Request ? input.url : String(input);
      if (!waiting.length) {
        trips.push([]);
        void depart();
      }
      trips.at(-1)?.push(`${method} ${url}`);
      await new Promise<void>((resolve) => waiting.push(resolve));
      return fetch(input, init);
    },
    get trips() {
      return trips;
    },
    get requests() {
      return trips.reduce((total, trip) => total + trip.length, 0);
    },
    reset() {
      trips = [];
    },
  };
}
