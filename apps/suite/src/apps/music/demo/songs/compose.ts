// AUTHORED-BY Claude Opus 5.6
/**
 * Writes a demo song's score: chords, bass, melody and light percussion over a simple form.
 * Everything comes from the style and the seed, so the same song is always the same music.
 */
import type { DemoSong, SongStyle } from "./spec";

export type Voice =
  | "epiano"
  | "piano"
  | "pad"
  | "strings"
  | "guitar"
  | "vibes"
  | "marimba"
  | "bell"
  | "flute"
  | "synth"
  | "bass"
  | "kick"
  | "snare"
  | "brush"
  | "hat"
  | "shaker"
  | "rim";

export interface Note {
  readonly voice: Voice;
  /** Seconds from the start of the song. */
  readonly at: number;
  readonly length: number;
  /** MIDI note number; ignored by percussion. */
  readonly pitch: number;
  /** 0 to 1. */
  readonly level: number;
  /** -1 (left) to 1 (right). */
  readonly pan: number;
  /** How much of the note goes to the reverb, 0 to 1. */
  readonly space: number;
}
export interface Score {
  readonly notes: readonly Note[];
  /** Seconds of music before the final ring and fade. */
  readonly body: number;
  /** Echo spacing in seconds for the voices that use it, or 0. */
  readonly echo: number;
}

/** Small, fast and good enough for music: Mulberry32. */
export function randomFrom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 0x100000000;
  };
}

const MODES = {
  major: [0, 2, 4, 5, 7, 9, 11],
  lydian: [0, 2, 4, 6, 7, 9, 11],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  minor: [0, 2, 3, 5, 7, 8, 10],
} as const;
/** Four-bar progressions as scale degrees, leaving out each mode's diminished chord. */
const PROGRESSIONS: Record<keyof typeof MODES, readonly (readonly number[])[]> = {
  major: [
    [0, 4, 5, 3],
    [0, 5, 3, 4],
    [3, 0, 4, 5],
    [5, 3, 0, 4],
    [0, 2, 3, 4],
    [1, 4, 0, 5],
    [3, 4, 2, 5],
  ],
  lydian: [
    [0, 1, 0, 4],
    [0, 1, 5, 4],
    [5, 1, 0, 0],
    [0, 4, 5, 1],
  ],
  dorian: [
    [0, 3, 0, 6],
    [0, 2, 3, 0],
    [0, 6, 3, 0],
    [2, 6, 0, 3],
  ],
  minor: [
    [0, 5, 2, 6],
    [0, 3, 5, 6],
    [5, 6, 0, 0],
    [0, 2, 6, 3],
    [3, 0, 5, 6],
  ],
};

type Comp = "held" | "pulse" | "bossa" | "arpeggio" | "waltz" | "broken" | "stabs";
type Beat = "none" | "soft" | "pop" | "bossa" | "waltz" | "swing";
interface Style {
  bpm: number;
  beats: 3 | 4;
  mode: keyof typeof MODES;
  /** Tonic pitch classes the songs of an album move between. */
  keys: readonly number[];
  chords: Voice;
  comp: Comp;
  /** Notes in a chord: 3 (triad) to 5 (ninth). */
  rich: number;
  under?: Voice;
  leads: readonly Voice[];
  answer: Voice;
  beat: Beat;
  swing: number;
  echo: boolean;
  space: number;
  /** How busy melodies are, 0 to 1. */
  busy: number;
}
const STYLES: Record<SongStyle, Style> = {
  horizon: {
    bpm: 78,
    beats: 4,
    mode: "major",
    keys: [2, 7, 9],
    chords: "epiano",
    comp: "pulse",
    rich: 4,
    under: "pad",
    leads: ["flute", "vibes"],
    answer: "bell",
    beat: "soft",
    swing: 0,
    echo: true,
    space: 0.4,
    busy: 0.4,
  },
  evening: {
    bpm: 106,
    beats: 4,
    mode: "dorian",
    keys: [9, 4, 2],
    chords: "synth",
    comp: "arpeggio",
    rich: 4,
    under: "pad",
    leads: ["synth", "epiano"],
    answer: "vibes",
    beat: "pop",
    swing: 0,
    echo: true,
    space: 0.3,
    busy: 0.55,
  },
  saltwater: {
    bpm: 96,
    beats: 3,
    mode: "major",
    keys: [7, 0, 2],
    chords: "guitar",
    comp: "waltz",
    rich: 3,
    leads: ["guitar", "flute"],
    answer: "flute",
    beat: "waltz",
    swing: 0,
    echo: false,
    space: 0.25,
    busy: 0.5,
  },
  sunroom: {
    bpm: 122,
    beats: 4,
    mode: "major",
    keys: [5, 10, 0],
    chords: "guitar",
    comp: "bossa",
    rich: 5,
    leads: ["vibes", "flute"],
    answer: "epiano",
    beat: "bossa",
    swing: 0,
    echo: false,
    space: 0.22,
    busy: 0.6,
  },
  rain: {
    bpm: 66,
    beats: 4,
    mode: "minor",
    keys: [4, 9, 11],
    chords: "strings",
    comp: "held",
    rich: 4,
    leads: ["strings", "piano"],
    answer: "piano",
    beat: "none",
    swing: 0,
    echo: false,
    space: 0.5,
    busy: 0.3,
  },
  garden: {
    bpm: 84,
    beats: 4,
    mode: "minor",
    keys: [0, 5, 7],
    chords: "epiano",
    comp: "stabs",
    rich: 5,
    leads: ["vibes", "guitar"],
    answer: "bell",
    beat: "swing",
    swing: 0.16,
    echo: true,
    space: 0.28,
    busy: 0.45,
  },
  nocturne: {
    bpm: 62,
    beats: 4,
    mode: "major",
    keys: [10, 3, 8],
    chords: "piano",
    comp: "broken",
    rich: 4,
    leads: ["piano"],
    answer: "strings",
    beat: "none",
    swing: 0,
    echo: false,
    space: 0.45,
    busy: 0.35,
  },
  golden: {
    bpm: 114,
    beats: 4,
    mode: "lydian",
    keys: [4, 9, 11],
    chords: "marimba",
    comp: "arpeggio",
    rich: 4,
    under: "strings",
    leads: ["synth", "marimba"],
    answer: "bell",
    beat: "pop",
    swing: 0,
    echo: true,
    space: 0.3,
    busy: 0.6,
  },
};

/** Melody rhythms over two bars: [beat, length] pairs, in 4/4 and 3/4, from calm to busy. */
const RHYTHMS: Record<3 | 4, readonly (readonly (readonly [number, number])[])[]> = {
  4: [
    [
      [0, 3],
      [4, 1.5],
      [5.5, 2.5],
    ],
    [
      [0, 1.5],
      [1.5, 1.5],
      [3, 2],
      [6, 1.5],
    ],
    [
      [0.5, 1],
      [1.5, 0.5],
      [2, 2],
      [4.5, 1],
      [5.5, 2],
    ],
    [
      [0, 1],
      [1, 0.5],
      [1.5, 1.5],
      [3, 1],
      [4, 1],
      [5, 0.5],
      [5.5, 2],
    ],
    [
      [0.5, 0.5],
      [1, 0.5],
      [1.5, 1],
      [2.5, 0.5],
      [3, 1],
      [4.5, 0.5],
      [5, 1],
      [6, 1.5],
    ],
  ],
  3: [
    [
      [0, 2],
      [2, 1],
      [3, 2.5],
    ],
    [
      [0, 1],
      [1, 1],
      [2, 1],
      [3, 2],
    ],
    [
      [0, 1.5],
      [1.5, 0.5],
      [2, 1],
      [3, 1],
      [4, 1.5],
    ],
    [
      [0, 0.5],
      [0.5, 0.5],
      [1, 1],
      [2, 1],
      [3, 1],
      [4, 0.5],
      [4.5, 1],
    ],
  ],
};

type Part = "intro" | "a" | "b" | "break" | "outro";
/** The order of four-bar phrases for a song of a given length. */
export function form(phrases: number): Part[] {
  const cycle: Part[] = ["a", "a", "b", "b", "a", "a", "break", "b", "b", "a", "a", "break"];
  const middle = Array.from(
    { length: Math.max(0, phrases - 2) },
    (_, i) => cycle[i % cycle.length] as Part,
  );
  // A chorus or a verse leads to the end, never a break.
  if (middle.at(-1) === "break") middle[middle.length - 1] = "a";
  return ["intro", ...middle, "outro"];
}

/** Rings on after the last bar, under the fade. */
const TAIL_SECONDS = 2;

export function compose(song: DemoSong): Score {
  const style = STYLES[song.style];
  const random = randomFrom(song.seed);
  const pick = <T>(items: readonly T[]): T => items[Math.floor(random() * items.length)] as T;
  const scale = MODES[style.mode];
  const tonic = pick(style.keys);
  const progressions = [...PROGRESSIONS[style.mode]];
  const take = () =>
    progressions.splice(Math.floor(random() * progressions.length), 1)[0] as readonly number[];
  const harmony = { a: take(), b: take(), break: take() };
  const lead = pick(style.leads);

  // The tempo gives way so that whole phrases fill the stated length exactly.
  const body = song.seconds - TAIL_SECONDS;
  const wanted = style.bpm * (0.95 + random() * 0.1);
  const phrases = Math.max(4, Math.round((body * wanted) / 60 / style.beats / 4));
  const bars = phrases * 4;
  const beat = body / (bars * style.beats);

  const notes: Note[] = [];
  const add = (
    voice: Voice,
    beats: number,
    length: number,
    pitch: number,
    level: number,
    pan = 0,
    space = style.space,
  ) => {
    // Off-beats lean back in swung styles, and nothing lands exactly on the grid.
    const swung = beats + (Math.abs((beats % 1) - 0.5) < 0.01 ? style.swing : 0);
    const at = Math.max(0, swung * beat + (random() - 0.5) * 0.012);
    if (at >= song.seconds - 0.5) return;
    notes.push({
      voice,
      at,
      length: length * beat,
      pitch,
      level: level * (0.92 + random() * 0.16),
      pan,
      space,
    });
  };

  /** Semitones above the tonic for a scale step that may run past the octave. */
  const step = (degree: number) =>
    (scale[((degree % 7) + 7) % 7] as number) + 12 * Math.floor(degree / 7);
  const pitchOf = (degree: number, octave: number) => tonic + 12 * octave + step(degree);
  /** Chord tones moved next to one centre, so chords change with small steps. */
  const voicing = (root: number, size: number, centre: number) => {
    const tones: number[] = [];
    for (let i = 0; i < size; i++) {
      // The bass plays the root, so rich chords leave it out.
      if (size === 5 && i === 0) continue;
      let pitch = pitchOf(root + i * 2, 4);
      while (pitch > centre + 7) pitch -= 12;
      while (pitch < centre - 6) pitch += 12;
      if (!tones.includes(pitch)) tones.push(pitch);
    }
    return tones.sort((a, b) => a - b);
  };
  const bassOf = (degree: number) => {
    let pitch = pitchOf(degree, 2);
    while (pitch > 45) pitch -= 12;
    while (pitch < 33) pitch += 12;
    return pitch;
  };

  // Each part has its own tune: two motifs that repeat and an ending, like a short song.
  interface Motif {
    rhythm: readonly (readonly [number, number])[];
    steps: number[];
  }
  const motif = (busy: number): Motif => {
    const choices = RHYTHMS[style.beats];
    const index = Math.min(
      choices.length - 1,
      Math.max(0, Math.round(busy * (choices.length - 1) + (random() - 0.5) * 1.6)),
    );
    const rhythm = choices[index] as Motif["rhythm"];
    let position = 0;
    const steps = rhythm.map((_, i) => {
      if (i) position += pick([-2, -1, -1, 1, 1, 2, i % 3 === 0 ? 3 : 1]);
      position = Math.max(-3, Math.min(5, position));
      return position;
    });
    return { rhythm, steps };
  };
  const tune = (busy: number) => {
    const first = motif(busy);
    const second = motif(busy * 0.8);
    return [first, second, first, motif(busy * 0.5)];
  };
  const tunes = { a: tune(style.busy), b: tune(Math.min(1, style.busy + 0.25)) };
  /** The scale step nearest to `from` that belongs to the chord. */
  const chordStep = (from: number, root: number) => {
    for (let distance = 0; distance < 4; distance++)
      for (const candidate of [from - distance, from + distance])
        if ([0, 2, 4].includes((((candidate - root) % 7) + 7) % 7)) return candidate;
    return from;
  };
  const melody = (
    voice: Voice,
    part: "a" | "b",
    half: 0 | 1,
    start: number,
    chords: readonly number[],
    level: number,
  ) => {
    const octave = voice === "guitar" || voice === "strings" ? 4 : 5;
    // Keep every tune in a singing range whatever the key.
    const lift = (part === "b" ? 3 : 0) - (tonic > 6 ? 7 : 0);
    for (const [index, phrase] of [0, 1].entries()) {
      const { rhythm, steps } = tunes[part][half * 2 + phrase] as Motif;
      const from = index * 2 * style.beats;
      for (const [i, [at, length]] of rhythm.entries()) {
        const bar = Math.min(3, Math.floor((from + at) / style.beats));
        const root = chords[bar] as number;
        const strong = at % 2 === 0 || length >= 1.5;
        let degree = 2 + lift + (steps[i] as number);
        if (strong) degree = chordStep(degree, root);
        const ending = half === 1 && phrase === 1 && i === rhythm.length - 1;
        if (ending) degree = chordStep(lift, root);
        add(
          voice,
          start + from + at,
          length * (voice === "strings" || voice === "flute" ? 0.98 : 0.9),
          pitchOf(degree, octave),
          level * (strong ? 1 : 0.82),
          0.12,
          style.space + 0.08,
        );
      }
    }
  };

  const comp = (
    at: number,
    root: number,
    bar: number,
    level: number,
    thin: boolean,
    held: number = style.beats,
  ) => {
    const voice = style.chords;
    const chord = voicing(root, style.rich, 60);
    const spread = (index: number) => ((index / Math.max(1, chord.length - 1)) * 2 - 1) * 0.35;
    const strike = (beats: number, length: number, force: number, roll = 0) => {
      for (const [i, pitch] of chord.entries())
        add(voice, at + beats + i * roll, length, pitch, level * force, spread(i));
    };
    switch (thin ? "held" : style.comp) {
      case "held":
        strike(0, held, 0.85, voice === "strings" ? 0 : 0.04);
        break;
      case "pulse":
        strike(0, 1.9, 0.9);
        strike(2, 1.4, 0.65);
        if (bar % 2) strike(3.5, 0.5, 0.5);
        break;
      case "stabs":
        strike(0, 1.4, 0.85);
        strike(1.5, 0.5, 0.5);
        if (bar % 2 === 0) strike(2.5, 1.4, 0.7);
        else strike(3, 0.9, 0.6);
        break;
      case "bossa":
        for (const [beats, force] of bar % 2
          ? ([
              [0.5, 0.75],
              [2, 0.85],
              [3, 0.6],
            ] as const)
          : ([
              [0, 0.9],
              [1.5, 0.7],
              [3, 0.75],
            ] as const))
          strike(beats, 0.9, force, 0.02);
        break;
      case "waltz":
        add(voice, at, 2.8, bassOf(root) + 12, level, -0.2);
        strike(1, 0.95, 0.6, 0.03);
        strike(2, 0.95, 0.5, 0.03);
        break;
      case "arpeggio": {
        const high = [...chord, (chord[0] as number) + 12];
        const order = [0, 2, 1, 3, 4, 3, 2, 1].map((i) => high[i % high.length] as number);
        for (let i = 0; i < style.beats * 2; i++)
          add(
            voice,
            at + i / 2,
            0.55,
            order[i % order.length] as number,
            level * (i % 4 === 0 ? 0.9 : 0.62),
            i % 2 ? 0.4 : -0.4,
          );
        break;
      }
      case "broken": {
        const low = bassOf(root) + 12;
        const run = [low, chord[1], chord[2], chord[0]].map((pitch) => pitch ?? low);
        for (let i = 0; i < 8; i++)
          add(
            voice,
            at + i / 2,
            i === 0 ? 3.6 : 1.4,
            (run[i % run.length] as number) + (i === 4 ? 7 : 0),
            level * (i % 4 === 0 ? 0.85 : 0.5),
            -0.25 + i * 0.05,
          );
        break;
      }
    }
  };

  const drums = (at: number, bar: number, level: number, fill: boolean) => {
    const hit = (voice: Voice, beats: number, force: number, pan = 0) =>
      add(voice, at + beats, 0.25, 0, level * force, pan, style.space * 0.35);
    switch (style.beat) {
      case "none":
        return;
      case "soft":
        hit("kick", 0, 0.8);
        hit("kick", 2.5, 0.45);
        hit("brush", 2, 0.55, 0.1);
        for (let i = 0; i < 4; i++) hit("shaker", i + 0.5, 0.4, 0.35);
        break;
      case "pop":
        hit("kick", 0, 0.95);
        hit("kick", 2, 0.8);
        if (bar % 2) hit("kick", 3.5, 0.5);
        hit("snare", 1, 0.55, 0.05);
        hit("snare", 3, 0.6, 0.05);
        for (let i = 0; i < 8; i++) hit("hat", i / 2, i % 2 ? 0.5 : 0.32, -0.3);
        break;
      case "swing":
        hit("kick", 0, 0.9);
        hit("kick", bar % 2 ? 2.5 : 1.5, 0.55);
        hit("snare", 1, 0.45);
        hit("snare", 3, 0.5);
        for (let i = 0; i < 8; i++) hit("hat", i / 2, i % 2 ? 0.3 : 0.45, 0.3);
        break;
      case "bossa":
        hit("kick", 0, 0.7);
        hit("kick", 1.5, 0.4);
        hit("kick", 2, 0.6);
        hit("kick", 3.5, 0.4);
        for (const beats of bar % 2 ? [0.5, 2, 3.5] : [0, 1.5, 3]) hit("rim", beats, 0.4, 0.25);
        for (let i = 0; i < 8; i++) hit("shaker", i / 2, i % 2 ? 0.45 : 0.28, -0.35);
        break;
      case "waltz":
        hit("kick", 0, 0.6);
        hit("brush", 1, 0.32, 0.15);
        hit("brush", 2, 0.38, 0.15);
        break;
    }
    if (fill)
      for (const [i, beats] of [style.beats - 1, style.beats - 0.75, style.beats - 0.5].entries())
        hit(style.beat === "waltz" ? "brush" : "snare", beats, 0.25 + i * 0.1, -0.1);
  };

  const parts = form(phrases);
  const seen = { a: 0, b: 0 };
  for (const [index, part] of parts.entries()) {
    const start = index * 4 * style.beats;
    const chords =
      part === "outro"
        ? [harmony.a[0], harmony.a[1], harmony.a[2], 0]
        : harmony[part === "intro" ? "a" : part];
    const quiet = part === "intro" || part === "outro" || part === "break";
    const full = part === "b";
    for (let bar = 0; bar < 4; bar++) {
      const at = start + bar * style.beats;
      const root = chords[bar] as number;
      const last = part === "outro" && bar === 3;
      // The final chord rings on under the fade.
      const ring = last ? style.beats + TAIL_SECONDS / beat : style.beats;
      comp(at, root, bar, quiet ? 0.62 : 0.6, last || part === "break", ring);
      if (style.under && (full || part === "break" || (part === "a" && seen.a > 1)))
        for (const [i, pitch] of voicing(root, 3, 64).entries())
          add(style.under, at, style.beats * 1.02, pitch, full ? 0.3 : 0.24, i - 1, 0.5);
      if (part !== "intro" && part !== "break") {
        const low = bassOf(root);
        const level = full ? 0.72 : 0.62;
        if (last || style.beat === "none" || style.beats === 3)
          add("bass", at, ring * 0.95, low, level * 0.9, 0, 0.05);
        else {
          const fifth = low + 7;
          add("bass", at, style.beat === "bossa" ? 1.4 : 1.7, low, level, 0, 0.05);
          add(
            "bass",
            at + (style.beat === "bossa" ? 1.5 : 2),
            0.8,
            fifth > 47 ? low : fifth,
            level * 0.8,
            0,
            0.05,
          );
          if (full || bar % 2) add("bass", at + 3.5, 0.45, low, level * 0.65, 0, 0.05);
        }
        if (!last && part !== "outro") drums(at, bar, full ? 0.62 : 0.5, bar === 3);
      }
    }
    if (part === "a" || part === "b") {
      const half = (seen[part] % 2) as 0 | 1;
      melody(lead, part, half, start, chords as number[], part === "b" ? 0.62 : 0.56);
      // The second verse and later get a sparse answer above the tune.
      if (part === "a" && seen.a >= 2 && style.answer !== lead)
        for (const bar of [1, 3])
          add(
            style.answer,
            start + bar * style.beats + style.beats / 2,
            style.beats / 2,
            pitchOf(chordStep(9, chords[bar] as number), 4),
            0.3,
            -0.45,
            style.space + 0.15,
          );
      seen[part]++;
    } else if (part === "break")
      for (let bar = 0; bar < 4; bar++)
        add(
          style.answer,
          start + bar * style.beats,
          style.beats * 0.9,
          pitchOf(chordStep(7 + (bar % 2), chords[bar] as number), 4),
          0.4,
          0.3,
          style.space + 0.15,
        );
  }
  return { notes, body, echo: style.echo ? beat * 0.75 : 0 };
}
