import type { Track } from "../project/model";
import manifest from "./studio21-assets.json";

type ManifestEntry = typeof manifest.files[number];
export type SampleFamily = "guitar" | "electric-bass" | "upright" | "kit" | "brush";
export interface InstrumentSample {
  buffer: AudioBuffer;
  pitch: number;
  layer: number;
  family: SampleFamily;
  tuneCents?: number;
}

export type StudioSamples = readonly InstrumentSample[];
const bufferCache = new Map<string, Promise<AudioBuffer | null>>();

export function fetchAudio(
  context: BaseAudioContext, relativePath: string, condition?: (source: AudioBuffer) => AudioBuffer,
): Promise<AudioBuffer | null> {
  const key = context.sampleRate + ":" + relativePath;
  const cached = bufferCache.get(key);
  if (cached) return cached;
  const loading = (async () => {
    try {
      const response = await fetch(import.meta.env.BASE_URL + relativePath, { signal: AbortSignal.timeout(3500) });
      if (!response.ok) return null;
      const audio = await context.decodeAudioData(await response.arrayBuffer());
      return condition ? condition(audio) : audio;
    } catch {
      return null;
    }
  })();
  bufferCache.set(key, loading);
  return loading.then(result => {
    if (!result && bufferCache.get(key) === loading) bufferCache.delete(key);
    return result;
  });
}

function conditioned(context: BaseAudioContext, source: AudioBuffer, sample: ManifestEntry): AudioBuffer {
  const channels = Array.from({ length: source.numberOfChannels }, (_, index) => source.getChannelData(index));
  const isHit = sample.family === "kit" || sample.family === "brush";
  const limit = Math.min(source.length, Math.floor(source.sampleRate * (isHit ? 2.1 : 4)));
  let peak = 0;
  const offsets = channels.map(channel => {
    let sum = 0;
    for (let frame = 0; frame < limit; frame++) sum += channel[frame];
    return sum / limit;
  });
  for (let index = 0; index < channels.length; index++) {
    const data = channels[index];
    for (let frame = 0; frame < limit; frame++) peak = Math.max(peak, Math.abs(data[frame] - offsets[index]));
  }
  if (peak < .0001) return source;
  let attack = 0;
  const threshold = peak * (isHit ? .009 : .016);
  const searchLength = Math.min(Math.floor(source.sampleRate * .30), limit);
  for (; attack < searchLength; attack++) {
    if (channels.some((channel, index) => Math.abs(channel[attack] - offsets[index]) > threshold)) break;
  }
  if (attack >= searchLength) attack = 0;
  const start = Math.max(0, attack - Math.round(source.sampleRate * .001));
  const length = Math.max(1, limit - start);
  const output = context.createBuffer(source.numberOfChannels, length, source.sampleRate);
  const gain = Math.min(3.6, .77 / peak);
  const inFrames = Math.max(1, Math.round(source.sampleRate * .00065));
  const outFrames = Math.max(1, Math.round(source.sampleRate * (isHit ? .025 : .045)));
  for (let index = 0; index < channels.length; index++) {
    const input = channels[index];
    const target = output.getChannelData(index);
    for (let frame = 0; frame < length; frame++) {
      const taper = Math.min(1, frame / inFrames, (length - 1 - frame) / outFrames);
      target[frame] = (input[frame + start] - offsets[index]) * gain * taper;
    }
  }
  return output;
}

export function familyFor(track: Pick<Track, "instrument" | "preset">): SampleFamily | undefined {
  if (track.instrument === "lead" && track.preset?.endsWith("-guitar")) return "guitar";
  if (track.instrument === "bass") return track.preset === "upright-bass" ? "upright" : "electric-bass";
  if (track.instrument === "drums") return track.preset === "jazz-brushes" ? "brush" : "kit";
  return undefined;
}

export async function loadStudioSamples(context: BaseAudioContext, families?: ReadonlySet<SampleFamily>): Promise<StudioSamples> {
  const selected = manifest.files.filter(sample => !families || families.has(sample.family as SampleFamily) ||
    (sample.family === "kit" && families.has("brush")));
  const values = await Promise.all(selected.map(async sample => {
    const buffer = await fetchAudio(context, "sounds/studio21/" + sample.name, audio => conditioned(context, audio, sample));
    return buffer ? {
      buffer, pitch: sample.pitch, layer: sample.layer, family: sample.family as SampleFamily, tuneCents: sample.tuneCents,
    } : null;
  }));
  return values.filter(value => value !== null);
}

export function nearestSample(
  bank: StudioSamples, family: SampleFamily, pitch: number, velocity: number, maximumShift: number,
): InstrumentSample | undefined {
  let best: InstrumentSample | undefined;
  let error = Number.POSITIVE_INFINITY;
  for (const sample of bank) {
    if (sample.family !== family || Math.abs(sample.pitch - pitch) > maximumShift) continue;
    const cost = Math.abs(sample.pitch - pitch) * 12 + Math.abs(sample.layer - velocity) / 10;
    if (cost < error) {
      error = cost;
      best = sample;
    }
  }
  return best;
}
