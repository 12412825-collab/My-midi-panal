import { describe, expect, it, vi } from "vitest";
import { BAR, PPQ, createProject, type Note } from "../project/model";
import type { AudioEngine } from "./engine";
import { PlaybackScheduler, compileSegment } from "./playback";
import { encodeWav, inspectMix, planWav } from "./wav";
import { effectiveEffects, instrumentPresets, presetById } from "../project/instrument-presets";

function fixture() {
  const project = createProject();
  project.bpm = 120;
  const note = (pitch: number, start: number, duration: number): Note => ({
    id: String(pitch), pitch, start, duration, velocity: 92,
  });
  project.tracks[0].notes = [note(60, 0, PPQ / 2), note(64, PPQ / 2, PPQ / 2)];
  project.tracks[1].notes = [note(48, 0, PPQ), note(51, PPQ, PPQ / 2)];
  return project;
}

function makeClock() {
  let currentTime = 0;
  let tick: (() => void) | null = null;
  const engine = {
    get now() { return currentTime; },
    unlock: vi.fn(async () => {}),
    sync: vi.fn(),
    observeClock: (listener: () => void) => {
      tick = listener;
      return () => { tick = null; };
    },
    scheduleNote: vi.fn<AudioEngine["scheduleNote"]>(),
    scheduleClick: vi.fn<AudioEngine["scheduleClick"]>(),
    cancelSchedule: vi.fn(),
    panic: vi.fn(),
  };
  const advance = (time: number) => {
    while (currentTime < time) {
      currentTime = Math.min(time, currentTime + .025);
      tick?.();
    }
  };
  return { engine, advance, scheduler: new PlaybackScheduler(engine) };
}

describe("audio-clock scheduling", () => {
  it("schedules simultaneous tracks once and never reschedules when the clock ticks", async () => {
    const project = fixture();
    const { scheduler, engine, advance } = makeClock();
    const onEnd = vi.fn();
    await scheduler.start(project, { position: 0, metronome: false, countIn: false, record: false, onEnd });
    expect(scheduler.countingIn).toBe(false);
    advance(1);
    const ids = project.tracks.map(track => track.id);
    expect(engine.scheduleNote.mock.calls).toHaveLength(4);
    const [first, second, third, fourth] = engine.scheduleNote.mock.calls;
    expect(first.slice(0, 3)).toEqual([ids[0], 60, 92]);
    expect(second.slice(0, 3)).toEqual([ids[1], 48, 92]);
    expect(third[3] - first[3]).toBeCloseTo(.25);
    expect(fourth[3] - first[3]).toBeCloseTo(.50);
    expect(second[4]).toBeCloseTo(.50);
    advance(3);
    expect(onEnd).toHaveBeenCalledOnce();
    expect(scheduler.position).toBe(BAR);
  });

  it("repeats just the notes in the chosen loop and clears ahead events on pause", async () => {
    const project = fixture();
    project.loop = { enabled: true, start: 0, end: PPQ };
    const { scheduler, engine, advance } = makeClock();
    await scheduler.start(project, { position: 0, metronome: false, countIn: false, record: false });
    advance(1.02);
    const counts = (pitch: number) => engine.scheduleNote.mock.calls.filter(call => call[1] === pitch).length;
    expect(counts(60)).toBe(3);
    expect(counts(64)).toBe(2);
    expect(counts(48)).toBe(3);
    expect(counts(51)).toBe(0);
    const paused = scheduler.pause();
    expect(paused).toBeGreaterThan(0);
    const calls = engine.scheduleNote.mock.calls.length;
    advance(3);
    expect(engine.scheduleNote.mock.calls.length).toBe(calls);
    expect(engine.panic).toHaveBeenCalledOnce();
    expect(scheduler.position).toBe(paused);
  });

  it("keeps the recording position fixed for four count-in beats from a non-zero cursor", async () => {
    const { scheduler, engine, advance } = makeClock();
    await scheduler.start(fixture(), { position: PPQ / 2, metronome: true, countIn: true, record: true });
    expect(scheduler.countingIn).toBe(true);
    advance(1.8);
    expect(scheduler.countingIn).toBe(true);
    expect(scheduler.position).toBe(PPQ / 2);
    expect(engine.scheduleClick.mock.calls.map(call => call[0])).toEqual([true, false, false, false]);
    expect(engine.scheduleNote.mock.calls).toHaveLength(0);
    advance(2.10);
    expect(scheduler.countingIn).toBe(false);
    expect(scheduler.position).toBeGreaterThan(PPQ / 2);
    expect(engine.scheduleNote).toHaveBeenCalled();
  });

  it("crops notes straddling a playback range while preserving their source pitches", () => {
    const project = fixture();
    expect(compileSegment(project, PPQ / 4, PPQ / 2, false)).toEqual([
      { kind: "note", tick: 0, duration: PPQ / 4, trackId: project.tracks[0].id, pitch: 60, velocity: 92 },
      { kind: "note", tick: 0, duration: PPQ / 4, trackId: project.tracks[1].id, pitch: 48, velocity: 92 },
    ]);
  });
});

it("encodes signed interleaved PCM and a standard stereo WAV header", () => {
  const data = [Float32Array.from([0, 1, -1]), Float32Array.from([.5, -.5, 0])];
  const bytes = encodeWav({ sampleRate: 44100, length: 3, numberOfChannels: 2, getChannelData: channel => data[channel] });
  const view = new DataView(bytes.buffer);
  expect(String.fromCharCode(...bytes.slice(0, 4))).toBe("RIFF");
  expect(String.fromCharCode(...bytes.slice(8, 12))).toBe("WAVE");
  expect(view.getUint16(22, true)).toBe(2);
  expect(view.getUint32(24, true)).toBe(44100);
  expect(view.getUint16(34, true)).toBe(16);
  expect(view.getUint32(40, true)).toBe(12);
  const samples = Array.from({ length: 6 }, (_, index) => view.getInt16(44 + index * 2, true));
  expect(samples).toEqual([0, 16384, 32767, -16384, -32768, 0]);
});

it("gives all stereo and stem renders a common sample count and applies appropriate mixer state", () => {
  const project = fixture();
  const [first, second] = project.tracks;
  first.effects = { delay: .8 };
  first.notes[0].start = BAR * 3;
  first.muted = true;
  second.solo = true;
  const mix = planWav(project, {});
  const firstStem = planWav(project, { trackIds: [first.id] });
  const secondStem = planWav(project, { trackIds: [second.id] });
  expect(firstStem.length).toBe(mix.length);
  expect(secondStem.length).toBe(mix.length);
  expect(firstStem.end).toBe(BAR * 4);
  expect(firstStem.masterLimit).toBe(false);
  expect(mix.masterLimit).toBe(true);
  expect(mix.selection.tracks.map(track => track.id)).toEqual([second.id]);
  expect(firstStem.selection.tracks[0]?.muted).toBe(false);
  expect(planWav(project, { trackIds: [first.id], preserveMixerState: true }).selection.tracks).toEqual([]);
});

it("reports the exact sample peak and RMS of a stereo buffer", () => {
  const data = [Float32Array.from([0, .5]), Float32Array.from([-.5, 0])];
  const stats = inspectMix({ length: 2, sampleRate: 2, numberOfChannels: 2, getChannelData: channel => data[channel] });
  expect(stats.durationSeconds).toBe(1);
  expect(stats.peak).toBe(.5);
  expect(stats.rms).toBeCloseTo(Math.sqrt(.125));
  expect(stats.peakDbfs).toBeCloseTo(-6.0206);
  expect(stats.rmsDbfs).toBeCloseTo(-9.0309);
});

it("keeps distinct guitar and jazz preset effects while honoring finite per-track overrides", () => {
  expect(new Set(instrumentPresets.map(preset => preset.id)).size).toBe(instrumentPresets.length);
  expect(presetById("upright-bass")?.instrument).toBe("bass");
  expect(presetById("jazz-brushes")?.instrument).toBe("drums");
  const clean = effectiveEffects({ instrument: "lead", preset: "chorus-guitar" });
  const fuzz = effectiveEffects({ instrument: "lead", preset: "fuzz-guitar" });
  expect(clean.chorus).toBeGreaterThan(fuzz.chorus);
  expect(fuzz.drive).toBeGreaterThan(clean.drive);
  expect(effectiveEffects({ instrument: "lead", preset: "fuzz-guitar", effects: { drive: 0, delay: 5, tone: Number.NaN } }))
    .toEqual({ ...fuzz, drive: 0, delay: 1 });
  expect(effectiveEffects({ instrument: "grand", preset: "fuzz-guitar" }).drive).toBe(0);
});
