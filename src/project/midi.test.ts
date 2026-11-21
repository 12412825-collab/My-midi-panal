import { describe, expect, it } from "vitest";
import { parseMidi, writeMidi, type MidiData } from "midi-file";
import { BAR, createDemo, createProject } from "./model";
import { exportMidi, importMidi, midiExportWarnings } from "./midi";

describe("Standard MIDI files", () => {
  it("round trips BPM, track names, notes, velocity, timing and program mapping", () => {
    const source = createDemo("funk");
    source.name = "深夜录音 🎹";
    source.bpm = 299;
    source.tracks[0].name = "黄昏钢琴";
    source.tracks[0].volume = 0;
    source.tracks[0].pan = -1;
    source.tracks[0].reverb = 1;
    source.tracks[0].notes[0].velocity = 127;
    source.tracks[0].notes[1].velocity = 1;
    source.tracks[0].notes[0].start = 0;
    const bytes = exportMidi(source);
    expect(new TextDecoder().decode(bytes.subarray(0, 4))).toBe("MThd");
    const { project, warnings } = importMidi(bytes.buffer);
    expect(warnings).toEqual([]);
    expect(project.bpm).toBe(source.bpm);
    expect(project.name).toBe(source.name);
    expect(project.tracks[0]).toMatchObject({ name: "黄昏钢琴", volume: 0, pan: -1, reverb: 1 });
    const compareTracks = (value: typeof source) => value.tracks.map((track) => ({
      name: track.name,
      instrument: track.instrument,
      notes: track.notes.map(({ pitch, start, duration, velocity }) => [start, pitch, duration, velocity])
        .sort((a, b) => a[0] - b[0] || a[1] - b[1]),
    }));
    expect(compareTracks(project)).toEqual(compareTracks(source));
  });

  it("keeps empty named project tracks, plus the rhythmic note data for an ordinary drum track", () => {
    const project = createProject();
    project.tracks[3].notes.push({ id: "drum", pitch: 36, velocity: 115, start: BAR, duration: 90 });
    const imported = importMidi(exportMidi(project).buffer).project;
    expect(imported.tracks).toHaveLength(4);
    expect(imported.tracks.map((track) => track.name)).toEqual(project.tracks.map((track) => track.name));
    expect(imported.tracks[3]).toMatchObject({ instrument: "drums", notes: [{ pitch: 36, start: BAR, duration: 90, velocity: 115 }] });
  });

  it("uses General MIDI guitar and upright bass programs while warning about studio-specific effects", () => {
    const source = createProject();
    Object.assign(source.tracks[0], { instrument: "lead", preset: "chorus-guitar" });
    Object.assign(source.tracks[1], { instrument: "lead", preset: "overdrive-guitar" });
    Object.assign(source.tracks[2], { instrument: "bass", preset: "upright-bass" });
    const bytes = exportMidi(source);
    const changes = parseMidi(bytes).tracks.flat().filter(event => event.type === "programChange");
    expect(changes.map(event => event.programNumber).slice(0, 3)).toEqual([27, 29, 32]);
    expect(importMidi(bytes.buffer).project.tracks.map(track => track.preset).slice(0, 3))
      .toEqual(["clean-guitar", "overdrive-guitar", "upright-bass"]);
    expect(midiExportWarnings(source).join(" ")).toMatch(/通用 MIDI 音色近似/);
  });

  it("flattens a tempo map and pedal against elapsed time; flags controllers and irregular time signatures", () => {
    const data: MidiData = {
      header: { format: 1, numTracks: 2, ticksPerBeat: 480 },
      tracks: [
        [
          { type: "setTempo", deltaTime: 0, microsecondsPerBeat: 500000 },
          { type: "timeSignature", deltaTime: 0, numerator: 3, denominator: 4, metronome: 24, thirtyseconds: 8 },
          { type: "setTempo", deltaTime: 480, microsecondsPerBeat: 1000000 },
          { type: "endOfTrack", deltaTime: 0 },
        ],
        [
          { type: "controller", deltaTime: 480, channel: 0, controllerType: 64, value: 127 },
          { type: "noteOn", deltaTime: 0, channel: 0, noteNumber: 60, velocity: 100 },
          { type: "pitchBend", deltaTime: 0, channel: 0, value: 403 },
          { type: "noteOff", deltaTime: 240, channel: 0, noteNumber: 60, velocity: 0 },
          { type: "controller", deltaTime: 240, channel: 0, controllerType: 64, value: 0 },
          { type: "endOfTrack", deltaTime: 0 },
        ],
      ],
    };
    const { project, warnings } = importMidi(Uint8Array.from(writeMidi(data)).buffer);
    expect(project.bpm).toBe(120);
    expect(project.tracks[0].notes).toMatchObject([{ start: 480, duration: 960, velocity: 100 }]);
    expect(warnings.join(" ")).toMatch(/速度变化.*4\/4.*CC64.*弯音/);
  });

  it("preserves same-pitch nested durations and velocity in the original track via MIDI voice channels", () => {
    const project = createProject();
    project.tracks[0].notes = [
      { id: "a", pitch: 60, start: 0, duration: 400, velocity: 99 },
      { id: "b", pitch: 60, start: 10, duration: 100, velocity: 111 },
      { id: "c", pitch: 60, start: 10, duration: 90, velocity: 95 },
    ];
    const bytes = exportMidi(project);
    const raw = parseMidi(bytes);
    expect(raw.tracks).toHaveLength(5);
    const voices = raw.tracks[1].filter((event) => event.type === "noteOn").map((event) => event.channel);
    expect(new Set(voices).size).toBe(3);
    const result = importMidi(bytes.buffer);
    expect(result.warnings).toEqual([]);
    expect(result.project.tracks).toHaveLength(4);
    expect(result.project.tracks[0].notes).toMatchObject(project.tracks[0].notes.map(({ id: _id, ...note }) => note));
  });

  it("reports drum channel collisions, mute and invalid MIDI inputs", () => {
    const project = createProject();
    project.tracks[3].muted = true;
    project.tracks[3].notes = [
      { id: "a", pitch: 36, start: 0, duration: 400, velocity: 99 },
      { id: "b", pitch: 36, start: 50, duration: 100, velocity: 111 },
    ];
    expect(midiExportWarnings(project).join(" ")).toMatch(/静音.*嵌套/);
    expect(() => importMidi(new ArrayBuffer(40))).toThrow(/标准/);
  });
});
