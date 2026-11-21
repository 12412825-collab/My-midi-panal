import type { Instrument } from "../project/model";
import { familyFor, fetchAudio, nearestSample, type InstrumentSample, type SampleFamily, type StudioSamples } from "./samples";

export interface Voice {
  release(time: number): void;
  cut(time: number): void;
  bend?(cents: number, time: number): void;
  modulate?(depth: number, time: number): void;
  onEnd?: () => void;
}

export type Samples = ReadonlyMap<number, AudioBuffer>;
const pianoSamples = [
  [21, "A0"], [36, "C2"], [42, "Fs2"], [48, "C3"], [54, "Fs3"],
  [60, "C4"], [66, "Fs4"], [72, "C5"], [78, "Fs5"], [84, "C6"], [96, "C7"],
] as const;

export async function loadPiano(context: BaseAudioContext): Promise<Samples> {
  const results = await Promise.all(pianoSamples.map(async ([key, name]) => {
    const buffer = await fetchAudio(context, "sounds/grand/" + name + ".mp3");
    return buffer ? [key, buffer] as const : null;
  }));
  return new Map(results.filter(entry => entry !== null));
}

const noiseCache = new WeakMap<BaseAudioContext, AudioBuffer>();

function noise(context: BaseAudioContext): AudioBuffer {
  const cached = noiseCache.get(context);
  if (cached) return cached;
  const buffer = context.createBuffer(1, Math.ceil(.75 * context.sampleRate), context.sampleRate);
  const data = buffer.getChannelData(0);
  let seed = 4303821;
  for (let index = 0; index < data.length; index++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
    data[index] = seed / 2147483648;
  }
  noiseCache.set(context, buffer);
  return buffer;
}

type Shape = { attack: number; decay: number; sustain: number; release: number; level: number };
type OscillatorLayer = [OscillatorType, number, number, number?];
type SynthSpec = Shape & { cutoff: number; layers: OscillatorLayer[] };
const synths: Record<Exclude<Instrument, "drums">, SynthSpec> = {
  grand: {
    attack: .004, decay: .75, sustain: .12, release: .20, level: .27, cutoff: 5400,
    layers: [["sine", 1, .64], ["triangle", 2, .19], ["sine", 3.003, .12], ["sine", 4.01, .05]],
  },
  electric: {
    attack: .007, decay: .65, sustain: .22, release: .24, level: .28, cutoff: 6700,
    layers: [["sine", 1, .8], ["sine", 1, .31, 3], ["sine", 2, .15]],
  },
  pad: {
    attack: .24, decay: .85, sustain: .67, release: .68, level: .23, cutoff: 2850,
    layers: [["triangle", 1, .45, -8], ["sawtooth", 1, .28, 6], ["triangle", 2, .19, -4], ["sine", .5, .15]],
  },
  soft: {
    attack: .04, decay: .42, sustain: .45, release: .24, level: .27, cutoff: 2700,
    layers: [["triangle", 1, .67], ["sine", 1, .38, 4], ["sine", 2, .16], ["sine", 3, .07]],
  },
  bass: {
    attack: .012, decay: .48, sustain: .54, release: .15, level: .40, cutoff: 870,
    layers: [["triangle", 1, .67], ["sine", 1, .35], ["triangle", .5, .30], ["sine", 2, .12]],
  },
  lead: {
    attack: .022, decay: .34, sustain: .59, release: .19, level: .26, cutoff: 3850,
    layers: [["sawtooth", 1, .48, -3], ["triangle", 1, .48, 5], ["square", 1, .13], ["sine", 2, .14]],
  },
};

const variations: Record<string, SynthSpec> = {
  "jazz-grand": { ...synths.grand, cutoff: 4400, decay: .70, release: .26 },
  "soft-grand": { ...synths.grand, attack: .012, cutoff: 3500, decay: .82, release: .30 },
  "warm-ep": { ...synths.electric, attack: .003, decay: 1.08, sustain: .32, cutoff: 5500,
    layers: [["sine", 1, .81], ["sine", 1, .22, 1.25], ["sine", 2, .10], ["sine", 4.01, .035]] },
  "jazz-ep": { ...synths.electric, attack: .005, decay: .58, cutoff: 7100 },
  "wide-pad": { ...synths.pad, attack: .20, release: .83 },
  "dusk-pad": { ...synths.pad, attack: .38, cutoff: 1780, release: .90,
    layers: [["triangle", 1, .65, -7], ["triangle", 1, .4, 8], ["sine", .5, .23]] },
  "glass-synth": { ...synths.soft, attack: .015, decay: .48, release: .28, cutoff: 4500,
    layers: [["sine", 1, .8], ["triangle", 2, .20], ["sine", 3.012, .14], ["sine", 4.92, .07]] },
  "round-bass": { ...synths.bass, cutoff: 670, release: .20 },
  "pulse-bass": { ...synths.bass, attack: .006, cutoff: 2100, decay: .32,
    layers: [["triangle", 1, .65], ["sawtooth", 1, .29], ["sine", .5, .29]] },
  "analog-lead": { ...synths.lead, cutoff: 4000, attack: .016, release: .26,
    layers: [["sawtooth", 1, .48, -6], ["sawtooth", 1, .38, 7], ["square", 1, .16], ["sine", 2, .08]] },
};

interface Signal {
  sources: AudioScheduledSourceNode[];
  nodes: AudioNode[];
  tuning: Array<{ parameter: AudioParam; cents: number }>;
}

function addOscillator(
  context: BaseAudioContext,
  output: AudioNode,
  time: number,
  layer: OscillatorLayer,
  hz: number,
  signal: Signal,
) {
  const [type, ratio, mix, detune = 0] = layer;
  const oscillator = context.createOscillator();
  const gain = context.createGain();
  oscillator.type = type;
  oscillator.frequency.value = Math.min(hz * ratio, context.sampleRate / 2 - 1);
  oscillator.detune.value = detune;
  gain.gain.value = mix;
  oscillator.connect(gain);
  gain.connect(output);
  oscillator.start(time);
  signal.sources.push(oscillator);
  signal.nodes.push(gain);
  signal.tuning.push({ parameter: oscillator.detune, cents: detune });
  return { oscillator, gain };
}

function connectSynth(
  context: BaseAudioContext,
  output: GainNode,
  instrument: Exclude<Instrument, "drums">,
  hz: number,
  time: number,
  velocity: number,
  signal: Signal,
  preset?: string,
): Shape {
  const spec = variations[preset ?? ""] ?? synths[instrument];
  const filter = context.createBiquadFilter();
  filter.type = "lowpass";
  filter.frequency.value = Math.min((spec.cutoff + hz * 1.2) * (.47 + velocity * .53), context.sampleRate / 2 - 1);
  filter.Q.value = instrument === "bass" ? .85 : .42;
  filter.connect(output);
  signal.nodes.push(filter);
  const oscillators = spec.layers.map(layer => addOscillator(context, filter, time, layer, hz, signal));
  if (instrument === "electric" || instrument === "grand") {
    const index = context.createGain();
    const tine = preset === "warm-ep";
    index.gain.setValueAtTime(hz * (tine ? .18 + velocity ** 2.5 * 1.8 : velocity * (instrument === "electric" ? 1.25 : .44)), time);
    index.gain.setTargetAtTime(hz * (tine ? .018 : .08), time + .006, tine ? .086 : .10);
    addOscillator(context, index, time, ["sine", 2.001, 1], hz, signal);
    index.connect(oscillators[0].oscillator.frequency);
    signal.nodes.push(index);
    if (tine) {
      const { gain } = addOscillator(context, filter, time, ["sine", 7.012, 1, 2], hz, signal);
      gain.gain.setValueAtTime(.10 * velocity ** 2, time);
      gain.gain.setTargetAtTime(0, time + .005, .025);
    }
  }
  return spec;
}

function connectSample(
  context: BaseAudioContext,
  output: GainNode,
  pitch: number,
  time: number,
  velocity: number,
  samples: Samples,
  signal: Signal,
  preset?: string,
): Shape | null {
  let closest = Number.POSITIVE_INFINITY;
  let buffer: AudioBuffer | undefined;
  for (const [key, candidate] of samples) {
    if (Math.abs(closest - pitch) > Math.abs(key - pitch)) {
      closest = key;
      buffer = candidate;
    }
  }
  if (!buffer) return null;
  const player = context.createBufferSource();
  player.buffer = buffer;
  player.playbackRate.value = 2 ** ((pitch - closest) / 12);
  const filter = context.createBiquadFilter();
  filter.type = "lowpass";
  filter.Q.value = .30;
  const mellow = preset === "soft-grand";
  const jazz = preset === "jazz-grand";
  filter.frequency.value = Math.min(mellow ? 2100 + 8800 * velocity : jazz ? 2300 + 11600 * velocity
    : 2700 + 15000 * velocity, context.sampleRate / 2 - 1);
  player.connect(filter);
  if (jazz) {
    const shelf = context.createBiquadFilter();
    shelf.type = "lowshelf";
    shelf.frequency.value = 190;
    shelf.gain.value = -1.9;
    filter.connect(shelf).connect(output);
    signal.nodes.push(shelf);
  } else filter.connect(output);
  player.start(time);
  signal.sources.push(player);
  signal.nodes.push(filter);
  signal.tuning.push({ parameter: player.detune, cents: 0 });
  return {
    attack: mellow ? .012 : .004, decay: .9, sustain: .96,
    release: mellow ? .30 : jazz ? .27 : .21, level: .63,
  };
}

const stringRecipes = {
  "clean-guitar": { length: 2.4, damping: .9955, smooth: .47, pick: .13, cutoff: 6300, body: 194, tail: .16, level: .45 },
  "chorus-guitar": { length: 2.25, damping: .9952, smooth: .49, pick: .14, cutoff: 5300, body: 196, tail: .17, level: .46 },
  "overdrive-guitar": { length: 2.6, damping: .9968, smooth: .43, pick: .16, cutoff: 5700, body: 242, tail: .19, level: .43 },
  "fuzz-guitar": { length: 2.75, damping: .9974, smooth: .36, pick: .17, cutoff: 6600, body: 280, tail: .21, level: .41 },
  "muted-guitar": { length: .65, damping: .965, smooth: .51, pick: .20, cutoff: 4100, body: 212, tail: .085, level: .50 },
  "upright-bass": { length: 2.35, damping: .9935, smooth: .65, pick: .29, cutoff: 1430, body: 137, tail: .18, level: .60 },
};

type StringRecipe = keyof typeof stringRecipes;
const strings = new WeakMap<BaseAudioContext, Map<string, AudioBuffer>>();

function stringMode(preset?: string): StringRecipe | undefined {
  return preset && Object.hasOwn(stringRecipes, preset) ? preset as StringRecipe : undefined;
}

function pluckBuffer(context: BaseAudioContext, mode: StringRecipe, pitch: number, hz: number): AudioBuffer {
  let bank = strings.get(context);
  if (!bank) {
    bank = new Map();
    strings.set(context, bank);
  }
  const key = mode + ":" + pitch;
  const cached = bank.get(key);
  if (cached) return cached;
  const spec = stringRecipes[mode];
  const buffer = context.createBuffer(1, Math.ceil(spec.length * context.sampleRate), context.sampleRate);
  const data = buffer.getChannelData(0);
  const delay = Math.max(3, context.sampleRate / hz - spec.smooth);
  const excitationLength = Math.ceil(delay) + 1;
  const excitation = new Float32Array(excitationLength);
  let seed = 387249 + pitch * 6197;
  for (let index = 0; index < excitation.length; index++) {
    seed = (Math.imul(1664525, seed) + 1013904223) | 0;
    excitation[index] = seed / 2147483648;
  }
  const offset = Math.max(1, Math.round(delay * spec.pick));
  for (let index = 0; index < excitation.length; index++) {
    const shifted = (index + excitation.length - offset) % excitation.length;
    data[index] = (excitation[index] * .58 - excitation[shifted] * .36)
      + .23 * Math.sin(index / delay * Math.PI * 2);
  }
  for (let index = excitationLength; index < data.length; index++) {
    const source = index - delay;
    const left = Math.floor(source);
    const blend = source - left;
    const point = data[left] * (1 - blend) + data[left + 1] * blend;
    const previous = data[left - 1] * (1 - blend) + data[left] * blend;
    data[index] = (point + (previous - point) * spec.smooth) * spec.damping;
  }
  const tail = Math.ceil(context.sampleRate * .08);
  for (let index = data.length - tail; index < data.length; index++) data[index] *= (data.length - index) / tail;
  if (bank.size >= 80) {
    const oldest = bank.keys().next().value;
    if (oldest !== undefined) bank.delete(oldest);
  }
  bank.set(key, buffer);
  return buffer;
}

function connectString(
  context: BaseAudioContext, output: GainNode, mode: StringRecipe, pitch: number, hz: number,
  time: number, velocity: number, signal: Signal,
): Shape {
  const spec = stringRecipes[mode];
  const player = context.createBufferSource();
  player.buffer = pluckBuffer(context, mode, pitch, hz);
  const body = context.createBiquadFilter();
  body.type = "peaking";
  body.frequency.value = spec.body;
  body.gain.value = 3.2;
  body.Q.value = .67;
  const pickup = context.createBiquadFilter();
  pickup.type = "lowpass";
  pickup.frequency.value = spec.cutoff * (.56 + .44 * velocity);
  pickup.Q.value = .55;
  player.connect(body).connect(pickup).connect(output);
  player.start(time);
  signal.sources.push(player);
  signal.nodes.push(body, pickup);
  signal.tuning.push({ parameter: player.detune, cents: 0 });
  return { attack: .003, decay: .52, sustain: .9, release: spec.tail, level: spec.level };
}

function connectRecorded(
  context: BaseAudioContext, output: GainNode, sample: InstrumentSample, family: SampleFamily, pitch: number,
  time: number, velocity: number, signal: Signal, preset?: string,
): Shape {
  const player = context.createBufferSource();
  player.buffer = sample.buffer;
  player.playbackRate.value = 2 ** ((pitch - sample.pitch) / 12);
  player.detune.value = sample.tuneCents ?? 0;
  const hit = family === "kit" || family === "brush";
  const jazz = preset === "jazz-brushes";
  const muted = preset === "muted-guitar";
  const bass = family === "upright" || family === "electric-bass";
  const filter = context.createBiquadFilter();
  filter.type = "lowpass";
  filter.Q.value = .49;
  const top = hit ? jazz ? 8300 : 12800 : bass ? family === "upright" ? 2800 : 4100 : 8700;
  filter.frequency.value = Math.min(context.sampleRate * .47, top * (.50 + velocity * .5));
  player.connect(filter).connect(output);
  player.start(time);
  signal.sources.push(player);
  signal.nodes.push(filter);
  if (!hit) signal.tuning.push({ parameter: player.detune, cents: player.detune.value });
  if (hit) return {
    attack: .002, decay: (sample.buffer.duration / player.playbackRate.value) / 2, sustain: 1, release: .04,
    level: jazz ? (sample.pitch === 36 ? .45 : .40) : sample.pitch === 36 ? .65 : sample.pitch === 38 ? .53 : .46,
  };
  return { attack: muted ? .003 : .004, decay: muted ? .22 : .72, sustain: muted ? .05 : .93,
    release: muted ? .09 : family === "upright" ? .19 : .16, level: bass ? .55 : .48 };
}

type Drum = "kick" | "snare" | "clap" | "closed" | "open" | "tom" | "ride" | "rim";
const mappedDrums: Record<number, Drum> = {
  35: "kick", 36: "kick", 37: "rim", 38: "snare", 39: "clap", 40: "snare", 41: "tom",
  42: "closed", 43: "tom", 44: "closed", 45: "tom", 46: "open", 47: "tom",
  48: "tom", 49: "ride", 50: "tom", 51: "ride", 52: "ride", 55: "ride", 57: "ride", 59: "ride",
};
const keyboardDrums: Drum[] = ["kick", "rim", "snare", "clap", "closed", "open", "closed", "tom", "tom", "ride", "open", "rim"];
const drumDecay: Record<Drum, number> = { kick: .18, snare: .16, clap: .20, closed: .069, open: .23, tom: .19, ride: .36, rim: .045 };

function connectDrum(context: BaseAudioContext, output: GainNode, pitch: number, time: number,
  strength: number, signal: Signal, preset?: string): Shape {
  const drum = mappedDrums[pitch] ?? keyboardDrums[pitch % 12];
  const brush = preset === "jazz-brushes";
  const punch = preset === "post-punk-drums";
  if (drum === "kick" || drum === "tom" || drum === "snare" || drum === "rim") {
    const hz = drum === "kick" ? (brush ? 61 : punch ? 53 : 56) : drum === "tom" ? 96 + (pitch % 6) * 12 : drum === "snare" ? 164 : 340;
    const bodyGain = drum === "snare" || drum === "rim" ? (brush ? .29 : .42) : 1;
    const { oscillator: body } = addOscillator(context, output, time, [drum === "rim" ? "triangle" : "sine", 1, bodyGain], hz, signal);
    body.frequency.setValueAtTime(hz * (drum === "kick" ? 2.8 : 1.55), time);
    body.frequency.exponentialRampToValueAtTime(hz, time + .045);
  }
  if (drum !== "kick" && drum !== "tom") {
    const player = context.createBufferSource();
    player.buffer = noise(context);
    const filter = context.createBiquadFilter();
    filter.type = drum === "snare" || drum === "clap" ? "bandpass" : "highpass";
    filter.frequency.value = drum === "snare" ? (brush ? 1940 : punch ? 1700 : 1430) : drum === "clap" ? 1900 :
      drum === "rim" ? 3000 : brush ? 5350 : 6600;
    filter.Q.value = .7;
    player.connect(filter).connect(output);
    if (brush && drum === "snare") {
      const color = context.createGain();
      filter.disconnect(output);
      color.gain.setValueAtTime(.08, time);
      color.gain.linearRampToValueAtTime(.85, time + .030);
      color.gain.linearRampToValueAtTime(.63, time + .058);
      color.gain.linearRampToValueAtTime(.95, time + .087);
      color.gain.setTargetAtTime(.08, time + .095, .075);
      filter.connect(color).connect(output);
      signal.nodes.push(color);
    }
    player.playbackRate.value = .89 + strength * .16;
    player.start(time, Math.min(.1, .00065 * pitch));
    signal.sources.push(player);
    signal.nodes.push(filter);
  }
  const level = drum === "kick" ? .53 : drum === "tom" ? .36 : drum === "snare" ? .37 : .29;
  return {
    attack: brush && drum === "snare" ? .023 : .003,
    decay: drumDecay[drum] * (brush ? 1.23 : punch ? .83 : 1), sustain: 0,
    release: .04, level: level * (brush ? .72 : 1),
  };
}

function setEnvelope(gain: AudioParam, amplitude: number, time: number, shape: Shape): void {
  gain.value = 0;
  gain.setValueAtTime(0, time);
  gain.linearRampToValueAtTime(amplitude, time + shape.attack);
  gain.setTargetAtTime(amplitude * shape.sustain, time + shape.attack, shape.decay / 4);
}

export function startVoice(
  context: BaseAudioContext, destination: AudioNode, instrument: Instrument, pitch: number,
  velocity: number, time: number, samples: Samples, preset?: string, studio: StudioSamples = [],
): Voice {
  const signal: Signal = { sources: [], nodes: [], tuning: [] };
  const envelope = context.createGain();
  envelope.connect(destination);
  signal.nodes.push(envelope);
  const strength = velocity / 127;
  const hz = 440 * 2 ** ((pitch - 69) / 12);
  const sampled = instrument === "grand"
    ? connectSample(context, envelope, pitch, time, strength, samples, signal, preset) : null;
  const family = familyFor({ instrument, preset });
  const hit = mappedDrums[pitch] ?? keyboardDrums[pitch % 12];
  const kitPitch = hit === "kick" ? 36 : hit === "snare" ? 38 : hit === "closed" ? 42 : hit === "open" ? 46 : -1;
  const original = instrument === "drums"
    ? family === "brush" ? nearestSample(studio, "brush", kitPitch, velocity, 0) ??
      (kitPitch !== 38 ? nearestSample(studio, "kit", kitPitch, 54, 0) : undefined)
      : nearestSample(studio, "kit", kitPitch, velocity, 0)
    : family ? nearestSample(studio, family, pitch, velocity, family === "electric-bass" ? 10 : 8) : undefined;
  const recorded = original ? connectRecorded(context, envelope, original, original.family,
    instrument === "drums" ? original.pitch : pitch, time, strength, signal, preset) : null;
  const plucked = stringMode(preset);
  const shape = sampled ?? recorded ?? (plucked ? connectString(context, envelope, plucked, pitch, hz, time, strength, signal)
    : instrument === "drums" ? connectDrum(context, envelope, pitch, time, strength, signal, preset)
      : connectSynth(context, envelope, instrument, hz, time, strength, signal, preset));
  const slope = sampled ? preset === "jazz-grand" ? 1.18 : 1.58 : recorded ? 1.28 : preset === "warm-ep" ? 1.48 : 1.22;
  const amplitude = shape.level * strength ** slope;
  setEnvelope(envelope.gain, amplitude, time, shape);
  let ended = false;
  let nextStop = Number.POSITIVE_INFINITY;
  let vibrato: { rate: OscillatorNode; depth: GainNode } | undefined;
  const voice: Voice = {
    release(at) {
      if (instrument !== "drums") stop(at, shape.release);
    },
    cut(at) { stop(at, .018); },
  };
  if (instrument !== "drums") {
    voice.bend = (cents, at) => {
      if (ended) return;
      for (const pitch of signal.tuning) pitch.parameter.setTargetAtTime(pitch.cents + cents, at, .008);
    };
    voice.modulate = (cents, at) => {
      if (ended) return;
      if (!vibrato) {
        if (cents <= 0) return;
        const rate = context.createOscillator();
        rate.frequency.value = 5.1;
        const depth = context.createGain();
        depth.gain.value = 0;
        rate.connect(depth);
        for (const pitch of signal.tuning) depth.connect(pitch.parameter);
        rate.start(at);
        vibrato = { rate, depth };
      }
      vibrato.depth.gain.setTargetAtTime(cents, at, .026);
    };
  }
  function stop(at: number, tail: number) {
    if (ended || at + tail >= nextStop) return;
    nextStop = at + tail;
    if (at >= time) {
      const hold = envelope.gain.cancelAndHoldAtTime;
      if (typeof hold === "function") hold.call(envelope.gain, at);
      else {
        const elapsed = at - time;
        const level = elapsed <= shape.attack ? amplitude * elapsed / shape.attack
          : amplitude * (shape.sustain + (1 - shape.sustain) * Math.exp(-(elapsed - shape.attack) * 4 / shape.decay));
        envelope.gain.cancelScheduledValues(at);
        envelope.gain.setValueAtTime(level, at);
      }
      envelope.gain.setTargetAtTime(0, at, tail / 5);
    } else {
      envelope.gain.cancelScheduledValues(0);
      envelope.gain.setValueAtTime(0, 0);
    }
    for (const source of signal.sources) source.stop(nextStop);
  }
  let active = signal.sources.length;
  for (const source of signal.sources) source.onended = () => {
    source.disconnect();
    active--;
    if (!active) {
      ended = true;
      for (const node of signal.nodes) node.disconnect();
      if (vibrato) {
        vibrato.rate.stop();
        vibrato.rate.disconnect();
        vibrato.depth.disconnect();
      }
      voice.onEnd?.();
    }
  };
  if (instrument === "drums") {
    nextStop = time + shape.decay * 2 + .03;
    for (const source of signal.sources) source.stop(nextStop);
  }
  return voice;
}
