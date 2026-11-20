import { describe, expect, it } from "vitest";
import { RecordingEngine, parseMidi } from "./recording";

describe("MIDI input and recording", () => {
  it("parses note on, both note off forms and only the supported controller", () => {
    expect(parseMidi([0x93, 60, 119])).toEqual({ kind: "on", channel: 3, pitch: 60, velocity: 119 });
    expect(parseMidi([0x83, 60, 47])).toEqual({ kind: "off", channel: 3, pitch: 60 });
    expect(parseMidi([0x93, 60, 0])).toEqual({ kind: "off", channel: 3, pitch: 60 });
    expect(parseMidi([0xb4, 64, 127])).toEqual({ kind: "sustain", channel: 4, value: 127 });
    expect(parseMidi([0xb4, 77, 127])).toBeNull();
    expect(parseMidi([0x90, 60])).toBeNull();
    expect(parseMidi([0x90, 128, 80])).toBeNull();
  });

  it("pairs overlapping duplicates FIFO and simultaneous notes independently", () => {
    const recorder = new RecordingEngine();
    recorder.input({ kind: "on", channel: 0, pitch: 60, velocity: 100 }, 10);
    recorder.input({ kind: "on", channel: 0, pitch: 64, velocity: 110 }, 10);
    recorder.input({ kind: "on", channel: 1, pitch: 60, velocity: 80 }, 20);
    recorder.input({ kind: "on", channel: 0, pitch: 60, velocity: 70 }, 30);
    recorder.input({ kind: "off", channel: 0, pitch: 60 }, 100);
    recorder.input({ kind: "off", channel: 0, pitch: 64 }, 130);
    recorder.input({ kind: "off", channel: 1, pitch: 60 }, 150);
    recorder.input({ kind: "off", channel: 0, pitch: 60 }, 160);
    const notes = recorder.finish(200);
    expect(notes.map(({ pitch, start, duration, velocity }) => [pitch, start, duration, velocity])).toEqual([
      [60, 10, 90, 100], [64, 10, 120, 110], [60, 20, 130, 80], [60, 30, 130, 70],
    ]);
  });

  it("closes sustain at pedal release, closes held notes on stop and clears for the next take", () => {
    const recorder = new RecordingEngine();
    recorder.input({ kind: "sustain", channel: 1, value: 127 }, 0);
    recorder.input({ kind: "on", channel: 1, pitch: 60, velocity: 127 }, 5);
    recorder.input({ kind: "on", channel: 0, pitch: 60, velocity: 126 }, 7);
    recorder.input({ kind: "off", channel: 1, pitch: 60 }, 10);
    recorder.input({ kind: "off", channel: 0, pitch: 60 }, 14);
    expect(recorder.preview(15).map((note) => note.duration)).toEqual([10, 7]);
    recorder.input({ kind: "sustain", channel: 1, value: 63 }, 25);
    recorder.input({ kind: "on", channel: 1, pitch: 55, velocity: 80 }, 30);
    expect(recorder.finish(55).map((note) => note.duration)).toEqual([20, 7, 25]);
    recorder.input({ kind: "on", channel: 1, pitch: 55, velocity: 80 }, 60);
    recorder.input({ kind: "off", channel: 1, pitch: 55 }, 64);
    expect(recorder.finish(90).map((note) => note.duration)).toEqual([4]);
    expect(recorder.preview(100)).toEqual([]);
  });
});
