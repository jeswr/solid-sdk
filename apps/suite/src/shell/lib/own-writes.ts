// AUTHORED-BY Claude Opus 5.6
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * What one open app has saved, field by field, so that a change it tries again later (see
 * `reportUnsaved`) never undoes a newer one: neither the person's own nor one made elsewhere.
 */
export function ownWrites() {
  const last = new Map<string, { at: number; value: unknown }>();
  let order = 0;
  const key = (record: string, field: string) => `${record} ${field}`;
  return {
    /** The place of a change in the order they were made. */
    begin: () => ++order,
    saved(record: string, values: object, at: number) {
      for (const [field, value] of Object.entries(values))
        last.set(key(record, field), { at, value });
    },
    /**
     * What is still to be saved of `patch`, made at `at` on a record that then held `base` and
     * now holds `now`: nothing that this app saved again later. Undefined if someone else has
     * changed one of these fields.
     */
    left<T extends object>(
      record: string,
      patch: T,
      base: object,
      now: object,
      at: number,
    ): Partial<T> | undefined {
      const values = (data: object) => new Map<string, unknown>(Object.entries(data));
      const before = values(base);
      const current = values(now);
      const rest: [string, unknown][] = [];
      for (const [field, value] of Object.entries(patch)) {
        const own = last.get(key(record, field));
        if (own && own.at > at) continue;
        const held = current.get(field);
        if (same(held, value)) {
          // As good as saved now: an older change tried again later must not undo it.
          last.set(key(record, field), { at, value });
          continue;
        }
        if (!same(held, own ? own.value : before.get(field))) return undefined;
        rest.push([field, value]);
      }
      return Object.fromEntries(rest) as Partial<T>;
    },
  };
}
