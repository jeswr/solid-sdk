// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { type AlignedPoint, mean } from "@jeswr/suite-insights";

/** Holidays and illnesses last about this long at most. */
const SPELL_DAYS = 10;
/** The least of a link's size that has to be there without any one spell. */
const KEPT = 0.6;

/** The sums over some days that tell how x, y and the day itself go together. */
type Sums = [
  ...[n: number, t: number, x: number, y: number, tt: number],
  ...[tx: number, ty: number, xx: number, xy: number, yy: number],
];
/** Around 0 with a spread of 1, so that neither unit matters. Not numbers where nothing varies. */
function standard(values: readonly number[]): number[] {
  // Scale before squaring so very small and very large finite readings keep their variation.
  const scale = values.reduce((max, value) => Math.max(max, Math.abs(value)), 0) || 1;
  const scaled = values.map((v) => v / scale);
  const centre = mean(scaled) as number;
  const spread = Math.sqrt(mean(scaled.map((v) => (v - centre) ** 2)) as number);
  return scaled.map((v) => (v - centre) / spread);
}
/** The sums over the days before each one, and last over all of them. */
function runningSums(at: readonly number[], pairs: readonly AlignedPoint[]): Sums[] {
  const x = standard(pairs.map((p) => p.x as number));
  const y = standard(pairs.map((p) => p.y as number));
  let sums: Sums = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  const running = [sums];
  for (const [i, t] of at.entries()) {
    const [a, b] = [x[i] as number, y[i] as number];
    const [n, st, sx, sy, tt, tx, ty, xx, xy, yy] = sums;
    sums = [
      ...([n + 1, st + t, sx + a, sy + b, tt + t * t] as const),
      ...([tx + t * a, ty + t * b, xx + a * a, xy + a * b, yy + b * b] as const),
    ];
    running.push(sums);
  }
  return running;
}
/** How x goes with y in the days summed, beyond a straight-line drift. 0 where one never varies. */
function steadyLink([n, t, x, y, tt, tx, ty, xx, xy, yy]: Sums): number {
  const drift = tt - (t * t) / n;
  const [dx, dy] = [tx - (t * x) / n, ty - (t * y) / n];
  const alongX = xx - (x * x) / n - (dx * dx) / drift;
  const alongY = yy - (y * y) / n - (dy * dy) / drift;
  // Also when nothing, or a single day, is left and there is no drift to divide by.
  if (!(alongX > 1e-9 && alongY > 1e-9)) return 0;
  return (xy - (x * y) / n - (dx * dy) / drift) / Math.sqrt(alongX * alongY);
}

export interface Spell {
  from: string;
  to: string;
}
/**
 * The shortest run of days that a link depends on, if there is one: left out, the rest go together
 * less than `KEPT` times as closely, or the other way round. One holiday or illness that made both
 * measures unusual looks like a link between them, and is no sign that they go together otherwise.
 *
 * Runs of up to ten days are tried, or a tenth of the time if that is longer. Of less than a month
 * a third is tried, since the few days left would say too little about a link that is real.
 */
export function restsOnSpell(pairs: readonly AlignedPoint[]): Spell | null {
  const first = Date.parse(pairs[0]?.day as string);
  const at = pairs.map((p) => (Date.parse(p.day) - first) / 86_400_000);
  const span = (at.at(-1) as number) + 1;
  const longest = Math.ceil(Math.max(Math.min(SPELL_DAYS, span / 3), span / 10));
  const running = runningSums(at, pairs);
  const total = running.at(-1) as Sums;
  const whole = steadyLink(total);
  for (let length = 1; length <= longest; length++) {
    let lowest = KEPT * Math.abs(whole);
    let found: Spell | null = null;
    let end = 0;
    for (const [start, day] of at.entries()) {
      while (end < at.length && (at[end] as number) < day + length) end++;
      const [before, until] = [running[start] as Sums, running[end] as Sums];
      const rest = total.map((sum, k) => sum - (until[k] as number) + (before[k] as number));
      const left = steadyLink(rest as Sums) * Math.sign(whole);
      if (left < lowest) {
        lowest = left;
        found = { from: pairs[start]?.day as string, to: pairs[end - 1]?.day as string };
      }
    }
    if (found) return found;
  }
  return null;
}
