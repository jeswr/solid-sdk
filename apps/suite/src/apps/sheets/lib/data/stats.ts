// AUTHORED-BY Claude Opus 5.6
export interface StatCell {
  value: string | number | boolean | null;
  /** As the sheet shows it. */
  shown: string;
  pattern?: string | undefined;
}
export interface ColumnStats {
  filled: number;
  empty: number;
  distinct: number;
  /** Undefined where the column holds no numbers. */
  numbers?: { count: number; sum: number; average: number; smallest: number; largest: number };
  /** The values found most, with how many cells hold each. */
  common: { shown: string; count: number }[];
}

export function columnStats(cells: readonly StatCell[], most = 10): ColumnStats {
  const found = new Map<string, { shown: string; count: number }>();
  let filled = 0;
  const numbers = { count: 0, sum: 0, average: 0, smallest: Infinity, largest: -Infinity };
  for (const { value, shown } of cells) {
    if (value === null || value === "") continue;
    filled++;
    const key = `${typeof value} ${value}`;
    const entry = found.get(key);
    if (entry) entry.count++;
    else found.set(key, { shown, count: 1 });
    if (typeof value !== "number") continue;
    numbers.count++;
    numbers.sum += value;
    numbers.smallest = Math.min(numbers.smallest, value);
    numbers.largest = Math.max(numbers.largest, value);
  }
  numbers.sum = Number(numbers.sum.toPrecision(15));
  numbers.average = Number((numbers.sum / numbers.count).toPrecision(15));
  return {
    filled,
    empty: cells.length - filled,
    distinct: found.size,
    ...(numbers.count > 0 && { numbers }),
    common: [...found.values()].sort((a, b) => b.count - a.count).slice(0, most),
  };
}
