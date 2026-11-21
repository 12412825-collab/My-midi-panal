import { projectEnd, tickToSeconds, type Project } from "../project/model";
import { effectiveEffects } from "../project/instrument-presets";
import { AudioGraph } from "./mix";
import { compileSegment } from "./playback";
import { familyFor, loadStudioSamples, type SampleFamily } from "./samples";
import { loadPiano } from "./voices";

export const WAV_MAX_SECONDS = 480;
const sampleRate = 44100;
const channels = 2;

export interface WavOptions {
  /** Stems retain the full project's duration, pan and track effects. */
  trackIds?: readonly string[];
  /** When true, the full project's mute/solo choices also apply to stems. */
  preserveMixerState?: boolean;
}

export interface MixMeasurement {
  durationSeconds: number;
  peak: number;
  rms: number;
  peakDbfs: number | null;
  rmsDbfs: number | null;
}

export interface WavRender extends MixMeasurement {
  bytes: Uint8Array<ArrayBuffer>;
}

export function encodeWav(buffer: Pick<AudioBuffer, "sampleRate" | "length" | "numberOfChannels" | "getChannelData">): Uint8Array<ArrayBuffer> {
  const frameBytes = buffer.numberOfChannels * 2;
  const dataBytes = buffer.length * frameBytes;
  const bytes = new Uint8Array(new ArrayBuffer(44 + dataBytes));
  const view = new DataView(bytes.buffer);
  bytes.set([82, 73, 70, 70], 0); // RIFF
  view.setUint32(4, 36 + dataBytes, true);
  bytes.set([87, 65, 86, 69, 102, 109, 116, 32], 8); // WAVEfmt
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, buffer.numberOfChannels, true);
  view.setUint32(24, buffer.sampleRate, true);
  view.setUint32(28, buffer.sampleRate * frameBytes, true);
  view.setUint16(32, frameBytes, true);
  view.setUint16(34, 16, true);
  bytes.set([100, 97, 116, 97], 36); // data
  view.setUint32(40, dataBytes, true);
  const samples = Array.from({ length: buffer.numberOfChannels }, (_, index) => buffer.getChannelData(index));
  let offset = 44;
  for (let frame = 0; frame < buffer.length; frame++) {
    for (const channel of samples) {
      const sample = Math.max(-1, Math.min(1, channel[frame]));
      view.setInt16(offset, Math.round(sample * (sample < 0 ? 32768 : 32767)), true);
      offset += 2;
    }
  }
  return bytes;
}

export function inspectMix(buffer: Pick<AudioBuffer, "length" | "sampleRate" | "numberOfChannels" | "getChannelData">): MixMeasurement {
  let peak = 0;
  let energy = 0;
  for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
    for (const sample of buffer.getChannelData(channel)) {
      peak = Math.max(peak, Math.abs(sample));
      energy += sample * sample;
    }
  }
  const rms = Math.sqrt(energy / Math.max(1, buffer.length * buffer.numberOfChannels));
  return {
    durationSeconds: buffer.length / buffer.sampleRate,
    peak, rms,
    peakDbfs: peak ? 20 * Math.log10(peak) : null,
    rmsDbfs: rms ? 20 * Math.log10(rms) : null,
  };
}

export function planWav(project: Project, options: WavOptions) {
  const end = projectEnd(project);
  const scale = tickToSeconds(1, project.bpm);
  const echoEnabled = project.tracks.some(track => track.notes.length && effectiveEffects(track).delay > 0);
  const tail = echoEnabled ? Math.min(6, 1.45 + 135 / project.bpm) : 1.65;
  const duration = end * scale + tail;
  if (duration > WAV_MAX_SECONDS) throw new Error("一次最多离线渲染约 8 分钟，含尾音。请缩短工程再导出 WAV。");
  const stemIds = options.trackIds && new Set(options.trackIds);
  const preserve = !stemIds || options.preserveMixerState;
  const anySolo = preserve && project.tracks.some(track => track.solo);
  const tracks = project.tracks
    .filter(track => (!stemIds || stemIds.has(track.id)) && (!preserve || (!track.muted && (!anySolo || track.solo))))
    .map(track => ({ ...track, muted: false, solo: false }));
  return { selection: { ...project, tracks }, length: Math.ceil(duration * sampleRate), end, scale, masterLimit: !stemIds };
}

export async function renderAudioBuffer(
  project: Project, options: WavOptions, renderRate = sampleRate, maxSeconds = Number.POSITIVE_INFINITY,
): Promise<AudioBuffer> {
  const { selection, length, end, scale, masterLimit } = planWav(project, options);
  const frames = renderRate === sampleRate ? length : Math.ceil(length / sampleRate * renderRate);
  const renderLength = Math.min(frames, Math.ceil(maxSeconds * renderRate));
  const context = new OfflineAudioContext(channels, renderLength, renderRate);
  const graph = new AudioGraph(context, false, masterLimit);
  graph.sync(selection);
  const active = selection.tracks.filter(track => track.notes.length);
  const families = new Set(active.map(familyFor).filter((family): family is SampleFamily => family !== undefined));
  const [samples, studioSamples] = await Promise.all([
    active.some(track => track.instrument === "grand") ? loadPiano(context) : new Map<number, AudioBuffer>(),
    loadStudioSamples(context, families),
  ]);
  for (const event of compileSegment(selection, 0, Math.min(end, maxSeconds / scale), false)) {
    if (event.kind !== "note") continue;
    graph.play(event.trackId, event.pitch, event.velocity, event.tick * scale, samples, studioSamples)
      ?.release((event.tick + event.duration) * scale);
  }
  return context.startRendering();
}

export async function renderWav(project: Project, options: WavOptions = {}): Promise<WavRender> {
  const buffer = await renderAudioBuffer(project, options);
  return { ...inspectMix(buffer), bytes: encodeWav(buffer) };
}

export async function measureMix(project: Project, options: WavOptions = {}): Promise<MixMeasurement> {
  return inspectMix(await renderAudioBuffer(project, options));
}

export async function exportWav(project: Project, options: WavOptions = {}): Promise<Uint8Array<ArrayBuffer>> {
  return encodeWav(await renderAudioBuffer(project, options));
}
