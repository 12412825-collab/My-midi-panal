import { describe, expect, it } from 'vitest';
import { InputRouter, SCREEN_CHANNEL, drumTrack } from './routing';
import { readTrace } from './trace';
import { createProject } from '../project/model';
import { RecordingEngine, type InputEvent } from '../project/recording';

const on = (channel: number, pitch: number, velocity = 91): InputEvent => ({ kind: 'on', channel, pitch, velocity });
const off = (channel: number, pitch: number): InputEvent => ({ kind: 'off', channel, pitch });
const sustain = (channel: number, value: number): InputEvent => ({ kind: 'sustain', channel, value });

describe('isolated MIDI input routing', () => {
  it('separates Pad, hardware piano and screen keyboard even when pitches overlap', () => {
    const router = new InputRouter();
    const piano = router.route(on(1, 36), 'hardware', 'piano');
    const pad = router.route(on(1, 72, 110), 'hardware', 'piano', { trackId: 'drums', pitch: 36 });
    const screen = router.route(on(1, 36), 'screen', 'piano');
    expect(piano).toEqual([{ trackId: 'piano', event: on(1, 36), monitor: true }]);
    expect(pad).toEqual([{ trackId: 'drums', event: on(33, 36, 110), monitor: true }]);
    expect(screen).toEqual([{ trackId: 'piano', event: on(SCREEN_CHANNEL, 36), monitor: true }]);
    expect(router.route(off(1, 72), 'hardware', 'different-piano', { trackId: 'other-drums', pitch: 38 }))
      .toEqual([{ trackId: 'drums', event: off(33, 36), monitor: true }]);
    expect(router.activePitches('drums')).toEqual([]);
    router.route(off(1, 36), 'hardware', 'different-piano');
    expect(router.activePitches('piano')).toEqual([36]);
    expect(router.route(off(1, 36), 'screen', 'different-piano'))
      .toEqual([{ trackId: 'piano', event: off(SCREEN_CHANNEL, 36), monitor: true }]);
  });

  it('keeps captured note durations separate and excludes drums from sustain', () => {
    const router = new InputRouter();
    const recorders = new Map([['piano', new RecordingEngine()], ['drums', new RecordingEngine()]]);
    const record = (input: InputEvent, tick: number, pad?: { trackId: string; pitch: number }) => {
      for (const event of router.route(input, 'hardware', 'piano', pad)) recorders.get(event.trackId)?.input(event.event, tick);
    };
    record(sustain(2, 127), 0);
    record(on(2, 60), 10);
    record(on(2, 79), 11, { trackId: 'drums', pitch: 38 });
    record(off(2, 60), 20);
    record(off(2, 79), 21, { trackId: 'drums', pitch: 38 });
    record(sustain(2, 0), 50);
    expect(recorders.get('piano')?.finish(70)).toMatchObject([{ pitch: 60, start: 10, duration: 40 }]);
    expect(recorders.get('drums')?.finish(70)).toMatchObject([{ pitch: 38, start: 11, duration: 10 }]);
  });

  it('releases hardware and Pad on disconnect while leaving screen notes', () => {
    const router = new InputRouter();
    router.route(on(0, 60), 'hardware', 'piano');
    router.route(on(0, 72), 'hardware', 'piano', { trackId: 'drums', pitch: 42 });
    router.route(sustain(0, 127), 'hardware', 'piano');
    router.route(on(9, 64), 'screen', 'piano');
    expect(router.release('hardware').map(item => item.event)).toEqual([sustain(0, 0), off(0, 60), off(32, 42)]);
    expect(router.activePitches('piano')).toEqual([64]);
    expect(router.release('hardware')).toEqual([]);
    expect(router.release()).toEqual([{ trackId: 'piano', event: off(SCREEN_CHANNEL, 64), monitor: true }]);
  });

  it('records repeated physical presses while an older release cannot cut the latest attack', () => {
    const router = new InputRouter();
    router.route(on(0, 60), 'hardware', 'piano');
    router.route(on(0, 60), 'hardware', 'piano');
    expect(router.route(off(0, 60), 'hardware', 'piano')[0].monitor).toBe(false);
    expect(router.route(off(0, 60), 'hardware', 'piano')[0].monitor).toBe(true);
    expect(router.route(off(0, 60), 'hardware', 'piano')).toEqual([]);
  });

  it('uses drums only for known routes and swallows learned pads with no destination', () => {
    const project = createProject();
    const drums = project.tracks.find(track => track.instrument === 'drums');
    expect(drumTrack(project, 'auto')).toBe(drums);
    expect(drumTrack(project, 'off')).toBeUndefined();
    expect(drumTrack(project, project.tracks[0].id)).toBeUndefined();
    const router = new InputRouter();
    expect(router.route(on(0, 79), 'hardware', 'piano', { pitch: 36 })).toEqual([]);
    expect(router.route(off(0, 79), 'hardware', 'piano')).toEqual([]);
  });
});

describe('diagnostic trace', () => {
  it('decodes velocity, Note On zero, Note Off, CC64, arbitrary CC and 14-bit bend', () => {
    expect(readTrace([0x93, 63, 111], 10)).toEqual({ kind: 'note-on', channel: 4, number: 63, value: 111, time: 10 });
    expect(readTrace([0x93, 63, 0], 11)).toMatchObject({ kind: 'note-off', value: 0 });
    expect(readTrace([0x83, 63, 42], 12)).toMatchObject({ kind: 'note-off', value: 42 });
    expect(readTrace([0xb3, 64, 127], 13)).toMatchObject({ kind: 'sustain', channel: 4, number: 64, value: 127 });
    expect(readTrace([0xb3, 74, 90], 14)).toMatchObject({ kind: 'cc', number: 74, value: 90 });
    expect(readTrace([0xe3, 9, 81], 15)).toMatchObject({ kind: 'bend', value: (81 << 7) | 9 });
    expect(readTrace([0xbd, 64, 128], 16)).toBeUndefined();
  });
});
