import type { Instrument } from "../project/model";

export interface Voice {
  release(time: number): void;
  cut(time: number): void;
  onEnd?: () => void;
}

export type Samples = ReadonlyMap<number, AudioBuffer>;
const pianoSamples = [
  [21, "A0"], [36, "C2"], [42, "Fs2"], [48, "C3"], [54, "Fs3"],
  [60, "C4"], [66, "Fs4"], [72, "C5"], [78, "Fs5"], [84, "C6"], [96, "C7"],
] as const;

export async function loadPiano(context: BaseAudioContext): Promise<Samples> {
  const results = await Promise.all(pianoSamples.map(async ([key, name]) => {
    try {
      const response = await fetch(import.meta.env.BASE_URL + "sounds/grand/" + name + ".mp3", {
        signal: AbortSignal.timeout(3500),
      });
      if (!response.ok) return null;
      return [key, await context.decodeAudioData(await response.arrayBuffer())] as const;
    } catch {
      return null;
    }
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

interface Signal {
  sources: AudioScheduledSourceNode[];
  nodes: AudioNode[];
}

function addOscillator(
  context: BaseAudioContext,
  output: AudioNode,
  time: number,
  layer: OscillatorLayer,
  hz: number,
  signal: Signal,
): OscillatorNode {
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
  return oscillator;
}

function connectSynth(
  context: BaseAudioContext,
  output: GainNode,
  instrument: Exclude<Instrument, "drums">,
  hz: number,
  time: number,
  velocity: number,
  signal: Signal,
): Shape {
  const spec = synths[instrument];
  const filter = context.createBiquadFilter();
  filter.type = "lowpass";
  filter.frequency.value = Math.min((spec.cutoff + hz * 1.2) * (.47 + velocity * .53), context.sampleRate / 2 - 1);
  filter.Q.value = instrument === "bass" ? .85 : .42;
  filter.connect(output);
  signal.nodes.push(filter);
  const oscillators = spec.layers.map(layer => addOscillator(context, filter, time, layer, hz, signal));
  if (instrument === "electric" || instrument === "grand") {
    const index = context.createGain();
    index.gain.setValueAtTime(hz * velocity * (instrument === "electric" ? 1.25 : .44), time);
    index.gain.setTargetAtTime(hz * .08, time + .006, .10);
    addOscillator(context, index, time, ["sine", 2.001, 1], hz, signal);
    index.connect(oscillators[0].frequency);
    signal.nodes.push(index);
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
  filter.frequency.value = Math.min(2700 + 15000 * velocity, context.sampleRate / 2 - 1);
  player.connect(filter).connect(output);
  player.start(time);
  signal.sources.push(player);
  signal.nodes.push(filter);
  return { attack: .004, decay: .9, sustain: .96, release: .21, level: .63 };
}

type Drum = "kick" | "snare" | "clap" | "closed" | "open" | "tom" | "ride" | "rim";
const mappedDrums: Record<number, Drum> = {
  35: "kick", 36: "kick", 37: "rim", 38: "snare", 39: "clap", 40: "snare", 41: "tom",
  42: "closed", 43: "tom", 44: "closed", 45: "tom", 46: "open", 47: "tom",
  48: "tom", 49: "ride", 50: "tom", 51: "ride", 52: "ride", 55: "ride", 57: "ride", 59: "ride",
};
const keyboardDrums: Drum[] = ["kick", "rim", "snare", "clap", "closed", "open", "closed", "tom", "tom", "ride", "open", "rim"];
const drumDecay: Record<Drum, number> = { kick: .18, snare: .16, clap: .20, closed: .069, open: .23, tom: .19, ride: .36, rim: .045 };

function connectDrum(context: BaseAudioContext, output: GainNode, pitch: number, time: number, signal: Signal): Shape {
  const drum = mappedDrums[pitch] ?? keyboardDrums[pitch % 12];
  if (drum === "kick" || drum === "tom" || drum === "snare" || drum === "rim") {
    const hz = drum === "kick" ? 56 : drum === "tom" ? 96 + (pitch % 6) * 12 : drum === "snare" ? 164 : 340;
    const bodyGain = drum === "snare" || drum === "rim" ? .42 : 1;
    const body = addOscillator(context, output, time, [drum === "rim" ? "triangle" : "sine", 1, bodyGain], hz, signal);
    body.frequency.setValueAtTime(hz * (drum === "kick" ? 2.8 : 1.55), time);
    body.frequency.exponentialRampToValueAtTime(hz, time + .045);
  }
  if (drum !== "kick" && drum !== "tom") {
    const player = context.createBufferSource();
    player.buffer = noise(context);
    const filter = context.createBiquadFilter();
    filter.type = drum === "snare" || drum === "clap" ? "bandpass" : "highpass";
    filter.frequency.value = drum === "snare" ? 1430 : drum === "clap" ? 1900 : drum === "rim" ? 3000 : 6600;
    filter.Q.value = .7;
    player.connect(filter).connect(output);
    player.start(time);
    signal.sources.push(player);
    signal.nodes.push(filter);
  }
  const level = drum === "kick" ? .53 : drum === "tom" ? .36 : drum === "snare" ? .37 : .29;
  return { attack: .003, decay: drumDecay[drum], sustain: 0, release: .04, level };
}

function setEnvelope(gain: AudioParam, amplitude: number, time: number, shape: Shape): void {
  gain.value = 0;
  gain.setValueAtTime(0, time);
  gain.linearRampToValueAtTime(amplitude, time + shape.attack);
  gain.setTargetAtTime(amplitude * shape.sustain, time + shape.attack, shape.decay / 4);
}

export function startVoice(
  context: BaseAudioContext, destination: AudioNode, instrument: Instrument, pitch: number,
  velocity: number, time: number, samples: Samples,
): Voice {
  const signal: Signal = { sources: [], nodes: [] };
  const envelope = context.createGain();
  envelope.connect(destination);
  signal.nodes.push(envelope);
  const strength = velocity / 127;
  const hz = 440 * 2 ** ((pitch - 69) / 12);
  const sampled = instrument === "grand" ? connectSample(context, envelope, pitch, time, strength, samples, signal) : null;
  const shape = sampled ?? (instrument === "drums" ? connectDrum(context, envelope, pitch, time, signal)
    : connectSynth(context, envelope, instrument, hz, time, strength, signal));
  const amplitude = shape.level * strength ** (sampled ? 1.45 : 1.22);
  setEnvelope(envelope.gain, amplitude, time, shape);
  let ended = false;
  let nextStop = Number.POSITIVE_INFINITY;
  const voice: Voice = {
    release(at) {
      if (instrument !== "drums") stop(at, shape.release);
    },
    cut(at) { stop(at, .018); },
  };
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
      voice.onEnd?.();
    }
  };
  if (instrument === "drums") {
    nextStop = time + shape.decay * 2 + .03;
    for (const source of signal.sources) source.stop(nextStop);
  }
  return voice;
}
