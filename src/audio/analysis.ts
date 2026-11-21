import type { Project, Track } from "../project/model";
import { effectiveEffects } from "../project/instrument-presets";
import { inspectMix, renderAudioBuffer, type MixMeasurement } from "./wav";

type AudioData = Pick<AudioBuffer, "length" | "sampleRate" | "numberOfChannels" | "getChannelData">;
const loudnessRate = 48_000;
const spectrumRate = 12_000;
const secondsPerWindow = .75;
const maxOverlapSeconds = 32;
const maxOverlapTracks = 12;
const bands = [
  { band: "低频", lowHz: 35, highHz: 150 },
  { band: "低中频", lowHz: 150, highHz: 500 },
  { band: "中频", lowHz: 500, highHz: 2000 },
  { band: "高频", lowHz: 2000, highHz: 5000 },
] as const;

type Band = typeof bands[number];
export interface TrackMixAnalysis extends MixMeasurement {
  id: string;
  name: string;
  bands: Array<Band & { relativeEnergy: number }>;
}

export interface FrequencyOverlap {
  band: Band["band"];
  lowHz: number;
  highHz: number;
  trackIds: [string, string];
  trackNames: [string, string];
  simultaneousWindows: number;
  weakerTrackId: string;
  recommendation: string;
}

export interface MixAnalysis extends MixMeasurement {
  /** Integrated K-weighted gated stereo loudness. Null means silence. */
  loudnessLufs: number | null;
  clippedSamples: number;
  warnings: string[];
  overlaps: FrequencyOverlap[];
  tracks: TrackMixAnalysis[];
  frequencyWindowSeconds: number;
}

export interface MixRecommendation {
  project: Project;
  before: MixAnalysis;
  after: MixAnalysis;
  changes: string[];
}

type Coefficients = readonly [b0: number, b1: number, b2: number, a1: number, a2: number];
// ITU-R BS.1770-5 Annex 1, Tables 1 and 2, at 48 kHz.
const kShelf: Coefficients = [1.53512485958697, -2.69169618940638, 1.19839281085285, -1.69065929318241, .73248077421585];
const kHighPass: Coefficients = [1, -2, 1, -1.99004745483398, .99007225036621];

class Biquad {
  private z1 = 0;
  private z2 = 0;
  private readonly b0: number;
  private readonly b1: number;
  private readonly b2: number;
  private readonly a1: number;
  private readonly a2: number;

  constructor([b0, b1, b2, a1, a2]: Coefficients) {
    this.b0 = b0;
    this.b1 = b1;
    this.b2 = b2;
    this.a1 = a1;
    this.a2 = a2;
  }

  read(input: number): number {
    const result = this.b0 * input + this.z1;
    this.z1 = this.b1 * input - this.a1 * result + this.z2;
    this.z2 = this.b2 * input - this.a2 * result;
    return result;
  }
}

const lufs = (energy: number) => -.691 + 10 * Math.log10(energy);

/** 400 ms, 75%-overlapped integrated K-weighted blocks, with two gates. */
export function integratedLoudness(buffer: AudioData): { loudnessLufs: number | null; clippedSamples: number } {
  if (buffer.sampleRate !== loudnessRate) throw new RangeError("Loudness analysis expects 48 kHz audio.");
  const hop = loudnessRate / 10;
  const moments = new Float64Array(Math.max(4, Math.ceil(buffer.length / hop)));
  let clippedSamples = 0;
  for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
    const data = buffer.getChannelData(channel);
    const shelf = new Biquad(kShelf);
    const highPass = new Biquad(kHighPass);
    for (let block = 0; block < moments.length; block++) {
      let energy = 0;
      for (let frame = block * hop; frame < Math.min((block + 1) * hop, data.length); frame++) {
        const value = data[frame];
        if (Math.abs(value) >= 1) clippedSamples++;
        const weighted = highPass.read(shelf.read(value));
        energy += weighted * weighted;
      }
      moments[block] += energy / hop;
    }
  }
  const gate = 10 ** ((-70 + .691) / 10);
  const aboveAbsolute: number[] = [];
  const count = Math.max(1, Math.floor(buffer.length / hop) - 3);
  for (let index = 0; index < count; index++) {
    const energy = (moments[index] + moments[index + 1] + moments[index + 2] + moments[index + 3]) / 4;
    if (energy > gate) aboveAbsolute.push(energy);
  }
  if (!aboveAbsolute.length) return { loudnessLufs: null, clippedSamples };
  const mean = aboveAbsolute.reduce((sum, value) => sum + value, 0) / aboveAbsolute.length;
  const gated = aboveAbsolute.filter(value => value > mean * .1);
  return { loudnessLufs: lufs(gated.reduce((sum, value) => sum + value, 0) / gated.length), clippedSamples };
}

function bandpass(band: Band): Biquad {
  const frequency = Math.sqrt(band.lowHz * band.highHz);
  const q = frequency / (band.highHz - band.lowHz);
  const omega = 2 * Math.PI * frequency / spectrumRate;
  const alpha = Math.sin(omega) / (2 * q);
  const factor = 1 / (1 + alpha);
  return new Biquad([alpha * factor, 0, -alpha * factor, -2 * Math.cos(omega) * factor, (1 - alpha) * factor]);
}

interface TimedSpectrum {
  track: TrackMixAnalysis;
  windows: Float64Array[];
}

export function spectrum(buffer: AudioData, track: Track): TimedSpectrum {
  const framesPerWindow = spectrumRate * secondsPerWindow;
  const windows = Array.from({ length: Math.ceil(buffer.length / framesPerWindow) }, () => new Float64Array(bands.length));
  const rawEnergy = new Float64Array(windows.length);
  for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
    const data = buffer.getChannelData(channel);
    const filters = bands.map(bandpass);
    for (let offset = 0; offset < data.length; offset++) {
      const windowIndex = Math.floor(offset / framesPerWindow);
      const input = data[offset];
      const row = windows[windowIndex];
      rawEnergy[windowIndex] += input * input;
      for (let band = 0; band < bands.length; band++) {
        const sample = filters[band].read(input);
        row[band] += sample * sample;
      }
    }
  }
  const totals = new Float64Array(bands.length);
  for (let row = 0; row < windows.length; row++) {
    const frames = Math.min(framesPerWindow, buffer.length - row * framesPerWindow);
    if (rawEnergy[row] < 1e-7 * frames * buffer.numberOfChannels) {
      windows[row].fill(0);
      continue;
    }
    for (let band = 0; band < bands.length; band++) {
      totals[band] += windows[row][band];
      windows[row][band] /= frames * buffer.numberOfChannels;
    }
  }
  const total = totals.reduce((sum, value) => sum + value, 0);
  return { windows, track: { ...inspectMix(buffer), id: track.id, name: track.name,
    bands: bands.map((band, index) => ({ ...band, relativeEnergy: total ? totals[index] / total : 0 })) } };
}

export function findOverlaps(entries: TimedSpectrum[]): FrequencyOverlap[] {
  const suggestions = [
    "保留主要低频轨，略降次要低频轨的音量或减少低频重叠的编排。",
    "先小幅减少较弱轨的温暖度，或下降约 1 dB。",
    "试听两轨是否争抢旋律焦点，可略微分开声像或降低次要轨音量。",
    "试着降低次要轨亮度，保留主要的音头及镲片细节。",
  ];
  const matches: Array<{ score: number; result: FrequencyOverlap }> = [];
  for (const [index, first] of entries.entries()) {
    for (const second of entries.slice(index + 1)) {
      for (const [bandIndex, band] of bands.entries()) {
        let shared = 0;
        let strength = 0;
        for (const [row, one] of first.windows.entries()) {
          const other = second.windows[row];
          if (!other) continue;
          const a = one[bandIndex], b = other[bandIndex];
          if (a < 1e-6 || b < 1e-6 || a < one.reduce((sum, value) => sum + value, 0) * .12
            || b < other.reduce((sum, value) => sum + value, 0) * .12) continue;
          const similarity = Math.min(a, b) / Math.max(a, b);
          if (similarity < .08) continue;
          shared++;
          strength += similarity;
        }
        if (!shared || (shared < 2 && first.windows.length >= 4)) continue;
        const softer = (first.track.rmsDbfs ?? -120) < (second.track.rmsDbfs ?? -120) ? first.track : second.track;
        matches.push({ score: strength, result: {
          ...band, trackIds: [first.track.id, second.track.id], trackNames: [first.track.name, second.track.name],
          simultaneousWindows: shared, weakerTrackId: softer.id, recommendation: suggestions[bandIndex],
        } });
      }
    }
  }
  return matches.sort((a, b) => b.score - a.score).slice(0, 8).map(item => item.result);
}

function inspectLoudness(buffer: AudioData) {
  return { ...inspectMix(buffer), ...integratedLoudness(buffer) };
}

export async function analyzeMix(project: Project): Promise<MixAnalysis> {
  const metrics = inspectLoudness(await renderAudioBuffer(project, {}, loudnessRate));
  const warnings: string[] = [];
  if (metrics.clippedSamples) warnings.push("检测到 " + metrics.clippedSamples + " 个达到 PCM 满量程的样本，建议降低主输出或推子。");
  else if (metrics.peakDbfs !== null && metrics.peakDbfs > -1) warnings.push("样本峰值高于 −1 dBFS，保留更多峰值余量有利于后续处理。");
  if (metrics.loudnessLufs === null) warnings.push("当前混音静音或低于响度测量门限。");
  else if (metrics.loudnessLufs < -24 && metrics.peakDbfs !== null && metrics.peakDbfs < -6) {
    warnings.push("相对本工作室的参考响度，此混音较轻且仍有余量。需要更响时可小幅提高主输出后复测。");
  }
  const anySolo = project.tracks.some(track => track.solo);
  const active = project.tracks.filter(track => track.notes.length && !track.muted && (!anySolo || track.solo) && track.volume > 0);
  const frequencyWindowSeconds = Math.min(maxOverlapSeconds, metrics.durationSeconds);
  if (active.length > maxOverlapTracks || metrics.durationSeconds > maxOverlapSeconds) {
    warnings.push("频段扫描使用开头 " + Math.round(frequencyWindowSeconds) + " 秒和最多 " + maxOverlapTracks + " 条有声音轨。");
  }
  const entries: TimedSpectrum[] = [];
  if (metrics.loudnessLufs !== null) {
    for (const track of active.slice(0, maxOverlapTracks)) {
      const buffer = await renderAudioBuffer(project, { trackIds: [track.id], preserveMixerState: true }, spectrumRate, maxOverlapSeconds);
      entries.push(spectrum(buffer, track));
    }
  }
  return { ...metrics, warnings, frequencyWindowSeconds, overlaps: findOverlaps(entries), tracks: entries.map(item => item.track) };
}

export function proposeMix(project: Project, before: MixAnalysis): { project: Project; changes: string[] } {
  const changes: string[] = [];
  if (before.loudnessLufs === null) return { project, changes };
  const adjusted = new Set<string>();
  const tracks = project.tracks.map((track): Track => {
    if (track.locked) return track;
    const conflict = before.overlaps.find(overlap => overlap.weakerTrackId === track.id &&
      !overlap.trackIds.some(id => adjusted.has(id)));
    if (!conflict || adjusted.size >= 3) return track;
    adjusted.add(track.id);
    const effects = effectiveEffects(track);
    if (conflict.lowHz >= 2000 && effects.tone > .25) {
      changes.push(track.name + " · 亮度降低 7 个百分点");
      return { ...track, effects: { ...track.effects, tone: effects.tone - .07 } };
    }
    if (conflict.lowHz === 150 && effects.warmth > .10) {
      changes.push(track.name + " · 温暖度降低 10 个百分点");
      return { ...track, effects: { ...track.effects, warmth: effects.warmth - .10 } };
    }
    changes.push(track.name + " · 轨道增益降低 1 dB");
    return { ...track, volume: track.volume * 10 ** (-1 / (20 * 1.22)) };
  });
  const loudnessAdjustment = Math.max(-4, Math.min(3, -16 - before.loudnessLufs));
  const peakHeadroom = before.peakDbfs === null ? 0 : -1.25 - before.peakDbfs;
  const gainDb = Math.min(loudnessAdjustment, peakHeadroom);
  const masterVolume = Math.abs(gainDb) >= .15
    ? Math.min(1, project.masterVolume * 10 ** (gainDb / (20 * 1.3))) : project.masterVolume;
  if (Math.abs(masterVolume - project.masterVolume) > 1e-6) {
    const delta = 20 * Math.log10((masterVolume / project.masterVolume) ** 1.3);
    changes.push("主输出增益 " + (delta >= 0 ? "+" : "") + delta.toFixed(1) + " dB");
  }
  return { project: changes.length ? { ...project, masterVolume, tracks } : project, changes };
}

export async function recommendMix(project: Project): Promise<MixRecommendation> {
  const before = await analyzeMix(project);
  const candidate = proposeMix(project, before);
  const after = candidate.project === project ? before : await analyzeMix(candidate.project);
  return { ...candidate, before, after };
}
