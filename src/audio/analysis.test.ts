import { describe, expect, it } from "vitest";
import { createProject } from "../project/model";
import { effectiveEffects, presetById } from "../project/instrument-presets";
import { findOverlaps, integratedLoudness, proposeMix, spectrum, type MixAnalysis } from "./analysis";
import { nearestSample, type InstrumentSample } from "./samples";

const sampleRate = 48000;

function tone(amplitude: number, copies = 1) {
  const data = Float32Array.from({ length: sampleRate }, (_, frame) =>
    amplitude * Math.sin(2 * Math.PI * 997 * frame / sampleRate));
  return {
    length: data.length, sampleRate, numberOfChannels: copies,
    getChannelData: () => data,
  };
}

describe("rendered audio measurements", () => {
  it("matches the ITU 997 Hz mono reference and stereo channel weighting", () => {
    expect(integratedLoudness(tone(.5)).loudnessLufs).toBeCloseTo(-9.03, 1);
    expect(integratedLoudness(tone(.5, 2)).loudnessLufs).toBeCloseTo(-6.02, 1);
    expect(integratedLoudness(tone(.25)).loudnessLufs).toBeCloseTo(-15.05, 1);
  });

  it("identifies silence and counts full-scale PCM samples directly", () => {
    expect(integratedLoudness(tone(0, 2))).toEqual({ loudnessLufs: null, clippedSamples: 0 });
    const clipped = integratedLoudness(tone(1.2, 2));
    expect(clipped.clippedSamples).toBeGreaterThan(0);
    expect(typeof clipped.loudnessLufs).toBe("number");
  });

  it("finds spectral competition only where the tracks share the same time windows", () => {
    const project = createProject();
    const rate = 12000;
    const bass = (from: number, to: number, velocity: number) => {
      const data = Float32Array.from({ length: rate * 3 }, (_, frame) =>
        frame >= from * rate && frame < to * rate ? velocity * Math.sin(2 * Math.PI * 110 * frame / rate) : 0);
      return { length: data.length, sampleRate: rate, numberOfChannels: 1, getChannelData: () => data };
    };
    const first = spectrum(bass(0, 1.5, .17), project.tracks[0]);
    const simultaneous = spectrum(bass(0, 1.5, .22), project.tracks[1]);
    const later = spectrum(bass(1.5, 3, .22), project.tracks[1]);
    const conflict = findOverlaps([first, simultaneous]).find(item => item.band === "低频");
    expect(conflict?.weakerTrackId).toBe(project.tracks[0].id);
    expect(conflict?.simultaneousWindows).toBe(2);
    expect(findOverlaps([first, later])).toEqual([]);
  });

  it("proposes small changes, preserves lock and note identities, and reserves peak headroom", () => {
    const project = createProject();
    const [locked, primary, secondary] = project.tracks;
    locked.locked = true;
    secondary.effects = { tone: .75 };
    const before: MixAnalysis = {
      durationSeconds: 4, peak: .91, rms: .12, peakDbfs: -.82, rmsDbfs: -18.4,
      clippedSamples: 0, loudnessLufs: -23, frequencyWindowSeconds: 4, tracks: [], warnings: [],
      overlaps: [
        { band: "高频", lowHz: 2000, highHz: 5000, trackIds: [locked.id, primary.id],
          trackNames: [locked.name, primary.name], weakerTrackId: locked.id, simultaneousWindows: 2, recommendation: "" },
        { band: "高频", lowHz: 2000, highHz: 5000, trackIds: [primary.id, secondary.id],
          trackNames: [primary.name, secondary.name], weakerTrackId: secondary.id, simultaneousWindows: 2, recommendation: "" },
      ],
    };
    const candidate = proposeMix(project, before);
    expect(candidate.project.tracks[0]).toBe(locked);
    expect(candidate.project.tracks[1]).toBe(primary);
    expect(candidate.project.tracks[2].notes).toBe(secondary.notes);
    expect(candidate.project.tracks[2].effects?.tone).toBeCloseTo(.68);
    expect(candidate.project.masterVolume).toBeLessThan(project.masterVolume);
    expect(candidate.changes).toHaveLength(2);
    expect(proposeMix(project, { ...before, loudnessLufs: null }).project).toBe(project);
  });
});

it("separates guitar presets by color and drive, with compensation before the user's fader", () => {
  const guitar = (preset: string) => effectiveEffects({ instrument: "lead", preset });
  expect(guitar("clean-guitar").drive).toBeLessThan(guitar("overdrive-guitar").drive);
  expect(guitar("overdrive-guitar").drive).toBeLessThan(guitar("fuzz-guitar").drive);
  expect(guitar("chorus-guitar").chorus).toBeGreaterThan(guitar("fuzz-guitar").chorus);
  expect(presetById("fuzz-guitar")?.trimDb).toBeLessThan(presetById("clean-guitar")?.trimDb ?? -10);
});

it("chooses by pitch before velocity and declines unsupported notes instead of extreme stretching", () => {
  const entry = (pitch: number, layer: number): InstrumentSample => ({
    pitch, layer, family: "guitar", buffer: {} as AudioBuffer,
  });
  const pair = [entry(40, 70), entry(40, 104), entry(45, 70)];
  expect(nearestSample(pair, "guitar", 40, 110, 8)).toBe(pair[1]);
  expect(nearestSample(pair, "guitar", 44, 110, 8)).toBe(pair[2]);
  expect(nearestSample(pair, "guitar", 60, 110, 8)).toBeUndefined();
});
