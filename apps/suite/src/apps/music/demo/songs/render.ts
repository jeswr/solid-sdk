// AUTHORED-BY Claude Opus 5.6
/**
 * Plays a demo song's score into a WAV file with a few small software instruments. Plain
 * arithmetic only: it runs in a worker, needs no audio device and always gives the same bytes
 * for the same song in the same browser.
 */
import { compose, type Note, randomFrom, type Voice } from "./compose";
import {
  type DemoSong,
  SONG_CHANNELS,
  SONG_RATE,
  songBytes,
  songFrames,
  WAV_HEADER_BYTES,
} from "./spec";

const RATE = SONG_RATE;
const TAU = Math.PI * 2;
const TABLE = 2048;

/** One cycle of a waveform with the given harmonic levels, kept below the top of the band. */
function cycle(levels: readonly number[], frequency: number): Float32Array {
  const table = new Float32Array(TABLE + 1);
  for (const [i, level] of levels.entries()) {
    const harmonic = i + 1;
    if (harmonic * frequency > RATE * 0.42) break;
    for (let n = 0; n <= TABLE; n++)
      table[n] = (table[n] as number) + level * Math.sin((TAU * harmonic * n) / TABLE);
  }
  return table;
}
const falling = (count: number, power: number) =>
  Array.from({ length: count }, (_, i) => (i + 1) ** -power);
const WARM = falling(14, 1.75);
const BOWED = falling(18, 1.25);
const BREATH = [1, 0.32, 0.12, 0.05, 0.02];
const REED = [1, 0.12, 0.4, 0.06, 0.18, 0.03, 0.08];
const ROUND = [1, 0.55, 0.22, 0.1, 0.04];

const hertz = (pitch: number) => 440 * 2 ** ((pitch - 69) / 12);

interface Sustained {
  levels: readonly number[];
  attack: number;
  release: number;
  /** Fraction of the level lost per second while held. */
  decay: number;
  vibrato: number;
  cents: number;
  gain: number;
  air?: number;
}
function sustained(pitch: number, seconds: number, tone: Sustained): Float32Array {
  const frequency = hertz(pitch) * 2 ** (tone.cents / 1200);
  const table = cycle(tone.levels, frequency);
  const held = Math.max(seconds, tone.attack);
  const out = new Float32Array(Math.ceil((held + tone.release) * RATE));
  const random = randomFrom(pitch * 7919);
  const increment = (frequency * TABLE) / RATE;
  const release = Math.exp(-5 / (tone.release * RATE));
  const attack = tone.attack * RATE;
  const heldFrames = held * RATE;
  const decay = Math.exp(-tone.decay / RATE);
  let phase = random() * TABLE;
  let level = 1;
  let off = 1;
  let bend = 1;
  let air = 0;
  for (let n = 0; n < out.length; n++) {
    // The vibrato moves slowly, so it is worked out a few hundred times a second.
    if (tone.vibrato && (n & 63) === 0) {
      const t = n / RATE;
      bend = 1 + tone.vibrato * Math.min(1, t * 1.6) * Math.sin(TAU * 5.1 * t);
    }
    phase += increment * bend;
    if (phase >= TABLE) phase -= TABLE;
    const at = phase | 0;
    const a = table[at] as number;
    let value = a + ((table[at + 1] as number) - a) * (phase - at);
    if (tone.air) {
      air += (random() * 2 - 1 - air) * 0.35;
      value += air * tone.air;
    }
    level *= decay;
    if (n > heldFrames) off *= release;
    const rise = n < attack ? n / attack : 1;
    out[n] = value * level * off * rise * rise * (3 - 2 * rise) * tone.gain;
  }
  return out;
}

/** Struck sounds: a few ringing partials, each with its own decay. */
function struck(
  pitch: number,
  seconds: number,
  partials: readonly (readonly [ratio: number, level: number, decay: number])[],
  gain: number,
  release = 0.18,
): Float32Array {
  const frequency = hertz(pitch);
  // Higher notes ring for less time, as real strings and bars do.
  const shorter = (frequency / 262) ** 0.55;
  const longest = Math.min(6 / ((partials[0]?.[2] ?? 1) * shorter), seconds + release);
  const out = new Float32Array(Math.ceil(longest * RATE));
  for (const [ratio, level, decay] of partials) {
    if (frequency * ratio > RATE * 0.42) continue;
    const angle = (TAU * frequency * ratio) / RATE;
    const damping = Math.exp((-decay * shorter) / RATE);
    const feed = 2 * damping * Math.cos(angle);
    const back = damping * damping;
    let one = level * Math.sin(-angle);
    let two = (level * Math.sin(-2 * angle)) / damping;
    for (let n = 0; n < out.length; n++) {
      const value = feed * one - back * two;
      two = one;
      one = value;
      out[n] = (out[n] as number) + value;
    }
  }
  shape(out, seconds, release, gain, 0.003);
  return out;
}
/** Soft start, and a quick damp once the key is let go. */
function shape(
  out: Float32Array,
  seconds: number,
  release: number,
  gain: number,
  attack: number,
): void {
  const from = seconds * RATE;
  const frames = release * RATE;
  const rise = attack * RATE;
  for (let n = 0; n < out.length; n++) {
    let level = gain;
    if (n < rise) level *= n / rise;
    if (n > from) level *= Math.max(0, 1 - (n - from) / frames) ** 2;
    out[n] = (out[n] as number) * level;
  }
}

function felt(pitch: number, seconds: number): Float32Array {
  const partials = Array.from({ length: 8 }, (_, i) => {
    const k = i + 1;
    return [k * Math.sqrt(1 + 0.0004 * k * k), k ** -1.9, 0.75 + 0.55 * i] as const;
  });
  return struck(pitch, seconds, partials, 0.62, 0.3);
}

function electric(pitch: number, seconds: number): Float32Array {
  const frequency = hertz(pitch);
  const release = 0.2;
  const out = new Float32Array(Math.ceil((seconds + release) * RATE));
  const sine = SINE;
  const increment = (frequency * TABLE) / RATE;
  const fade = Math.exp((-1.05 * (frequency / 262) ** 0.5) / RATE);
  const soften = Math.exp(-3.2 / RATE);
  const ping = Math.exp(-16 / RATE);
  let phase = 0;
  let level = 1;
  let bite = 1.15;
  let tine = frequency * 7 < RATE * 0.4 ? 0.1 : 0;
  for (let n = 0; n < out.length; n++) {
    phase += increment;
    if (phase >= TABLE) phase -= TABLE;
    const modulator = sine[phase | 0] as number;
    const at = phase + (modulator * (bite + 0.18) * TABLE) / TAU;
    const wrapped = at - TABLE * Math.floor(at / TABLE);
    out[n] =
      ((sine[wrapped | 0] as number) + tine * (sine[((phase * 7) | 0) & (TABLE - 1)] as number)) *
      level;
    level *= fade;
    bite *= soften;
    tine *= ping;
  }
  shape(out, seconds, release, 0.5, 0.004);
  return out;
}
const SINE = Float32Array.from({ length: TABLE + 1 }, (_, n) => Math.sin((TAU * n) / TABLE));

/** A plucked string: a burst of noise going round a delay line that slowly loses its edge. */
function plucked(pitch: number, seconds: number): Float32Array {
  const frequency = hertz(pitch);
  const period = RATE / frequency;
  const release = 0.25;
  const out = new Float32Array(Math.ceil((Math.min(seconds, 6) + release) * RATE));
  const random = randomFrom(pitch * 104729);
  // The averaging filter delays by half a sample; the rest of the period is interpolated.
  const delay = period - 0.5;
  const whole = Math.floor(delay);
  const part = delay - whole;
  const loss = Math.exp(-3.4 / (frequency * (1.9 - Math.min(1.2, frequency / 700))));
  const burst = Math.ceil(period);
  let soft = 0;
  let mean = 0;
  const line = new Float32Array(out.length);
  for (let n = 0; n < burst && n < line.length; n++) {
    soft += (random() * 2 - 1 - soft) * 0.42;
    line[n] = soft;
    mean += soft;
  }
  mean /= burst;
  for (let n = 0; n < burst && n < line.length; n++) line[n] = (line[n] as number) - mean;
  let before = 0;
  for (let n = 0; n < line.length; n++) {
    const a = n - whole >= 0 ? (line[n - whole] as number) : 0;
    const b = n - whole - 1 >= 0 ? (line[n - whole - 1] as number) : 0;
    const read = a + (b - a) * part;
    line[n] = (line[n] as number) + loss * 0.5 * (read + before);
    before = read;
    out[n] = line[n] as number;
  }
  shape(out, Math.min(seconds, 6), release, 1.55, 0.001);
  return out;
}

function drum(voice: Voice): Float32Array {
  const random = randomFrom(voice.length * 65537 + voice.charCodeAt(0));
  const seconds = { kick: 0.42, snare: 0.24, brush: 0.3, hat: 0.09, shaker: 0.12, rim: 0.07 }[
    voice as "kick"
  ];
  const out = new Float32Array(Math.ceil(seconds * RATE));
  let phase = 0;
  let low = 0;
  let lower = 0;
  for (let n = 0; n < out.length; n++) {
    const t = n / RATE;
    const noise = random() * 2 - 1;
    // Subtracting a smoothed copy keeps only the airy top of the noise.
    low += (noise - low) * (voice === "hat" || voice === "shaker" ? 0.75 : 0.45);
    lower += (low - lower) * 0.12;
    const bright = noise - low;
    const middle = low - lower;
    switch (voice) {
      case "kick":
        phase += (TAU * (46 + 70 * Math.exp(-t * 34))) / RATE;
        out[n] = Math.sin(phase) * Math.exp(-t * 11) * Math.min(1, n / 40) * 1.05;
        break;
      case "snare":
        phase += (TAU * 186) / RATE;
        out[n] =
          (middle * 0.75 * Math.exp(-t * 21) + Math.sin(phase) * 0.3 * Math.exp(-t * 30)) *
          Math.min(1, n / 24);
        break;
      case "brush":
        out[n] = middle * 0.55 * Math.min(1, t * 45) * Math.exp(-t * 15);
        break;
      case "hat":
        out[n] = bright * 0.75 * Math.exp(-t * 62);
        break;
      case "shaker":
        out[n] = bright * 0.8 * Math.min(1, t * 60) * Math.exp(-t * 38);
        break;
      default:
        phase += (TAU * 820) / RATE;
        out[n] = (Math.sin(phase) + 0.5 * Math.sin(phase * 2.31)) * 0.5 * Math.exp(-t * 85);
    }
  }
  return out;
}

const PADS: Partial<Record<Voice, Sustained>> = {
  pad: {
    levels: WARM,
    attack: 0.55,
    release: 0.9,
    decay: 0.05,
    vibrato: 0.0012,
    cents: 0,
    gain: 0.34,
  },
  strings: {
    levels: BOWED,
    attack: 0.2,
    release: 0.5,
    decay: 0.08,
    vibrato: 0.0032,
    cents: 0,
    gain: 0.26,
  },
  flute: {
    levels: BREATH,
    attack: 0.07,
    release: 0.18,
    decay: 0.12,
    vibrato: 0.004,
    cents: 0,
    gain: 0.5,
    air: 0.05,
  },
  synth: {
    levels: REED,
    attack: 0.012,
    release: 0.22,
    decay: 1.5,
    vibrato: 0.0015,
    cents: 0,
    gain: 0.42,
  },
  bass: {
    levels: ROUND,
    attack: 0.01,
    release: 0.09,
    decay: 1.1,
    vibrato: 0,
    cents: 0,
    gain: 0.72,
  },
};
/** Played twice a little out of tune, left and right, for width. */
const WIDE: Partial<Record<Voice, number>> = { pad: 7, strings: 5 };

/** One note of an instrument, mono. */
export function play(voice: Voice, pitch: number, seconds: number, cents: number): Float32Array {
  const pad = PADS[voice];
  if (pad) return sustained(pitch, seconds, { ...pad, cents });
  switch (voice) {
    case "epiano":
      return electric(pitch, seconds);
    case "piano":
      return felt(pitch, seconds);
    case "guitar":
      return plucked(pitch, seconds);
    case "vibes":
      return struck(
        pitch,
        seconds + 0.6,
        [
          [1, 1, 1.1],
          [4, 0.22, 3.4],
          [9.6, 0.05, 10],
        ],
        0.55,
        0.5,
      );
    case "marimba":
      return struck(
        pitch,
        seconds + 0.3,
        [
          [1, 1, 5],
          [3.98, 0.3, 14],
          [9.2, 0.1, 30],
        ],
        0.75,
      );
    case "bell":
      return struck(
        pitch,
        seconds + 0.9,
        [
          [1, 1, 1.5],
          [2.76, 0.28, 3],
          [5.4, 0.12, 6],
        ],
        0.42,
        0.6,
      );
    default:
      return drum(voice);
  }
}

/** Mixes each different note once and reuses it: songs repeat themselves a great deal. */
function mix(song: DemoSong, left: Float32Array, right: Float32Array): void {
  const score = compose(song);
  const wet = new Float32Array(left.length);
  const echoes = score.echo ? new Float32Array(left.length) : undefined;
  const made = new Map<string, Float32Array>();
  const sound = (note: Note, cents: number) => {
    // A fiftieth of a second is finer than anyone hears a note end.
    const length = Math.max(1, Math.round(note.length * 50)) / 50;
    const key = `${note.voice} ${note.pitch} ${length} ${cents}`;
    let samples = made.get(key);
    if (!samples) {
      samples = play(note.voice, note.pitch, length, cents);
      made.set(key, samples);
    }
    return samples;
  };
  const lay = (samples: Float32Array, note: Note, pan: number, level: number) => {
    const from = Math.round(note.at * RATE);
    const count = Math.min(samples.length, left.length - from);
    const angle = ((Math.max(-1, Math.min(1, pan)) + 1) * Math.PI) / 4;
    const toLeft = Math.cos(angle) * level * Math.SQRT2;
    const toRight = Math.sin(angle) * level * Math.SQRT2;
    const toWet = note.space * level;
    for (let n = 0; n < count; n++) {
      const value = samples[n] as number;
      const at = from + n;
      left[at] = (left[at] as number) + value * toLeft;
      right[at] = (right[at] as number) + value * toRight;
      wet[at] = (wet[at] as number) + value * toWet;
    }
    if (echoes && ECHOED.has(note.voice)) {
      const send = level * 0.3;
      for (let n = 0; n < count; n++)
        echoes[from + n] = (echoes[from + n] as number) + (samples[n] as number) * send;
    }
  };
  for (const note of score.notes) {
    const level = note.level * 0.34;
    const wide = WIDE[note.voice];
    if (wide) {
      lay(sound(note, -wide), note, note.pan * 0.4 - 0.6, level * 0.72);
      lay(sound(note, wide), note, note.pan * 0.4 + 0.6, level * 0.72);
    } else lay(sound(note, 0), note, note.pan, level);
  }
  if (echoes) echo(echoes, left, right, wet, Math.round(score.echo * RATE));
  room(wet, left, right);
}
const ECHOED = new Set<Voice>(["flute", "vibes", "synth", "bell", "marimba"]);

/** Repeats that alternate sides and grow darker. */
function echo(
  send: Float32Array,
  left: Float32Array,
  right: Float32Array,
  wet: Float32Array,
  gap: number,
): void {
  let dark = 0;
  for (let n = gap; n < send.length; n++) {
    dark += ((send[n - gap] as number) - dark) * 0.5;
    const value = dark;
    send[n] = (send[n] as number) + value * 0.42;
    if ((((n / gap) | 0) & 1) === 0) left[n] = (left[n] as number) + value;
    else right[n] = (right[n] as number) + value;
    left[n] = (left[n] as number) + value * 0.35;
    right[n] = (right[n] as number) + value * 0.35;
    wet[n] = (wet[n] as number) + value * 0.3;
  }
}

/** A small, soft room (Schroeder: parallel combs, then two all-passes) for each side. */
function room(send: Float32Array, left: Float32Array, right: Float32Array): void {
  for (const [side, spread] of [
    [left, 0],
    [right, 13],
  ] as const) {
    const sum = new Float32Array(send.length);
    for (const length of [613, 661, 709, 757]) {
      const size = length + spread;
      const line = new Float32Array(size);
      let at = 0;
      let dark = 0;
      for (let n = 0; n < send.length; n++) {
        const out = line[at] as number;
        dark += (out - dark) * 0.62;
        line[at] = (send[n] as number) + dark * 0.845;
        if (++at === size) at = 0;
        sum[n] = (sum[n] as number) + out;
      }
    }
    for (const length of [241, 83]) {
      const size = length + spread;
      const line = new Float32Array(size);
      let at = 0;
      for (let n = 0; n < sum.length; n++) {
        const held = line[at] as number;
        const input = sum[n] as number;
        line[at] = input + held * 0.5;
        if (++at === size) at = 0;
        sum[n] = held - input * 0.5;
      }
    }
    for (let n = 0; n < sum.length; n++) side[n] = (side[n] as number) + (sum[n] as number) * 0.3;
  }
}

const FADE_IN = 0.02;
const FADE_OUT = 2.5;
/** Average level of every finished song, so one album is not louder than the next. */
const TARGET_LEVEL = 0.115;
const KNEE = 0.62;
const CEILING = 0.92;

/** The complete WAV file of a song: 16-bit stereo, exactly `songBytes(song)` long. */
export function renderSong(song: DemoSong): Uint8Array<ArrayBuffer> {
  const frames = songFrames(song);
  const left = new Float32Array(frames);
  const right = new Float32Array(frames);
  mix(song, left, right);

  let energy = 0;
  // Remove anything below hearing before measuring how loud the song is.
  for (const side of [left, right]) {
    let slow = 0;
    for (let n = 0; n < frames; n++) {
      const value = side[n] as number;
      slow += (value - slow) * 0.004;
      const clean = value - slow;
      side[n] = clean;
      energy += clean * clean;
    }
  }
  const gain = TARGET_LEVEL / Math.max(1e-6, Math.sqrt(energy / (frames * 2)));

  const bytes = new Uint8Array(songBytes(song));
  header(new DataView(bytes.buffer), frames);
  const samples = new Int16Array(bytes.buffer, WAV_HEADER_BYTES);
  const fadeFrom = frames - FADE_OUT * RATE;
  for (let n = 0; n < frames; n++) {
    let level = gain;
    if (n < FADE_IN * RATE) level *= n / (FADE_IN * RATE);
    if (n > fadeFrom) level *= ((frames - 1 - n) / (frames - 1 - fadeFrom)) ** 1.6;
    samples[n * 2] = Math.round(limit((left[n] as number) * level) * 32767);
    samples[n * 2 + 1] = Math.round(limit((right[n] as number) * level) * 32767);
  }
  return bytes;
}
/** Peaks bend over smoothly instead of clipping. */
function limit(value: number): number {
  const size = Math.abs(value);
  if (size <= KNEE) return value;
  const range = CEILING - KNEE;
  return Math.sign(value) * (KNEE + range * Math.tanh((size - KNEE) / range));
}

function header(view: DataView, frames: number): void {
  const text = (offset: number, value: string) => {
    for (let i = 0; i < value.length; i++) view.setUint8(offset + i, value.charCodeAt(i));
  };
  const data = frames * SONG_CHANNELS * 2;
  text(0, "RIFF");
  view.setUint32(4, WAV_HEADER_BYTES - 8 + data, true);
  text(8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, SONG_CHANNELS, true);
  view.setUint32(24, RATE, true);
  view.setUint32(28, RATE * SONG_CHANNELS * 2, true);
  view.setUint16(32, SONG_CHANNELS * 2, true);
  view.setUint16(34, 16, true);
  text(36, "data");
  view.setUint32(40, data, true);
}
