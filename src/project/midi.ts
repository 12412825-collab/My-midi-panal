import { Midi } from "@tonejs/midi";
import { parseMidi as parseFile, writeMidi as writeFile, type MidiEvent } from "midi-file";
import {
  BAR, MAX_BPM, MAX_TICK, MIN_BPM, PPQ, createProject, createTrack,
  type Instrument, type Note, type Project,
} from "./model";
import { RecordingEngine } from "./recording";

const programs: Record<Instrument, number> = { grand: 0, electric: 4, pad: 89, soft: 88, bass: 33, lead: 81, drums: 0 };
const gmPresets = new Map<number, { preset: string; instrument: Instrument }>([
  [27, { preset: "clean-guitar", instrument: "lead" }],
  [28, { preset: "muted-guitar", instrument: "lead" }],
  [29, { preset: "overdrive-guitar", instrument: "lead" }],
  [30, { preset: "fuzz-guitar", instrument: "lead" }],
  [32, { preset: "upright-bass", instrument: "bass" }],
]);
const presetPrograms = new Map(Array.from(gmPresets, ([program, { preset }]) => [preset, program]));
presetPrograms.set("chorus-guitar", 27);
const melodicChannels = Array.from({ length: 16 }, (_, channel) => channel).filter((channel) => channel !== 9);
const exactPrograms = new Map(
  Object.entries(programs)
    .filter(([instrument]) => instrument !== "drums")
    .map(([instrument, program]) => [program, instrument as Instrument]),
);

type AbsoluteEvent = MidiEvent & { tick: number };
type ChannelEvent = Extract<AbsoluteEvent, { channel: number }>;
type Tempo = { tick: number; microseconds: number };

// Sequencer-specific marker for standard note channels grouped into one Sketch Studio track.
const voiceLaneMarker = [0x7d, 0x4d, 0x53, 0x53, 1];

function isVoiceLaneMarker(event: MidiEvent): boolean {
  return event.type === "sequencerSpecific" &&
    event.data.length === voiceLaneMarker.length && voiceLaneMarker.every((byte, index) => event.data[index] === byte);
}

function absoluteTrack(events: MidiEvent[]): AbsoluteEvent[] {
  let tick = 0;
  return events.map((event) => {
    tick += event.deltaTime;
    return { ...event, tick };
  });
}

function readName(value: string | undefined): string {
  if (!value) return "";
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(value, (character) => character.charCodeAt(0))).trim();
  } catch {
    return value.trim();
  }
}

function midiName(name: string): string {
  return Array.from(new TextEncoder().encode(name), (byte) => String.fromCharCode(byte)).join("");
}

function timing(tracks: AbsoluteEvent[][], ppq: number, warnings: Set<string>) {
  const tempos = new Map<number, number>([[0, 500000]]);
  for (const track of tracks) {
    for (const event of track) {
      if (event.type === "setTempo") {
        if (event.microsecondsPerBeat <= 0) throw new Error("MIDI 文件内含无效速度");
        tempos.set(event.tick, event.microsecondsPerBeat);
      }
    }
  }
  const changes: Tempo[] = Array.from(tempos, ([tick, microseconds]) => ({ tick, microseconds }))
    .sort((a, b) => a.tick - b.tick);
  const originalBpm = 60_000_000 / changes[0].microseconds;
  const bpm = Math.min(MAX_BPM, Math.max(MIN_BPM, Math.round(originalBpm * 100) / 100));
  const boundedBpm = originalBpm < MIN_BPM - 0.01 || originalBpm > MAX_BPM + 0.01;
  const variableTempo = changes.some((tempo) => tempo.microseconds !== changes[0].microseconds);
  if (boundedBpm) warnings.add("源 BPM 超出 20–300 范围，已换算到可用 BPM，保留实际演奏时间。");
  if (variableTempo) warnings.add("速度变化已转换为固定 BPM，保留音符的实际演奏时间，原节拍网格可能改变。");
  let elapsed = 0;
  const timedChanges = changes.map((tempo, index) => {
    if (index > 0) elapsed += (tempo.tick - changes[index - 1].tick) / ppq * changes[index - 1].microseconds;
    return { ...tempo, elapsed };
  });
  function toTick(tick: number): number {
    let scaled = tick * PPQ / ppq;
    if (variableTempo || boundedBpm) {
      let low = 0;
      let high = timedChanges.length - 1;
      while (low < high) {
        const middle = Math.ceil((low + high) / 2);
        if (timedChanges[middle].tick <= tick) low = middle;
        else high = middle - 1;
      }
      const tempo = timedChanges[low];
      const microseconds = tempo.elapsed + (tick - tempo.tick) / ppq * tempo.microseconds;
      scaled = microseconds * bpm * PPQ / 60_000_000;
    }
    const result = Math.round(scaled);
    if (!Number.isSafeInteger(result) || result > MAX_TICK) throw new Error("MIDI 文件超出了可编辑时间范围");
    if (Math.abs(scaled - result) > 0.00001) warnings.add("部分音符时间已取整到 480 PPQ 的最近一刻度。");
    return result;
  }
  return { bpm, toTick };
}

const unsupportedMeta: Partial<Record<MidiEvent["type"], string>> = {
  sequenceNumber: "序列编号", text: "文本", copyrightNotice: "版权元数据",
  instrumentName: "乐器名元数据", lyrics: "歌词", marker: "标记", cuePoint: "提示点",
  channelPrefix: "通道前缀", portPrefix: "端口前缀", smpteOffset: "SMPTE 偏移",
  keySignature: "调号", sequencerSpecific: "软件专用元数据", unknownMeta: "未知元数据",
  sysEx: "SysEx", endSysEx: "SysEx",
};

function instrumentFor(program: number, channel: number, warnings: Set<string>): Instrument {
  if (channel === 9) return "drums";
  const exact = exactPrograms.get(program);
  if (exact) return exact;
  warnings.add("部分 General MIDI 音色已映射到最接近的内置音色。");
  if (program < 8) return program < 4 ? "grand" : "electric";
  if (program >= 32 && program < 40) return "bass";
  if (program >= 80 && program < 88) return "lead";
  if (program >= 88 && program < 96) return "pad";
  return "soft";
}

function readPart(
  events: ChannelEvent[],
  channel: number,
  terminalTick: number,
  toTick: (tick: number) => number,
  warnings: Set<string>,
) {
  const recorder = new RecordingEngine();
  let program = 0;
  let volume: number | undefined;
  let pan: number | undefined;
  let reverb: number | undefined;
  let firstNoteTick: number | undefined;
  const held = new Map<number, number>();
  const release = (event: Extract<ChannelEvent, { type: "noteOn" | "noteOff" }>) => {
    const count = held.get(event.noteNumber) ?? 0;
    if (count === 0) warnings.add("已忽略没有起点的 Note Off。");
    else held.set(event.noteNumber, count - 1);
    if (event.velocity > 0) warnings.add("未保留独立的 Note Off 力度。");
    recorder.input({ kind: "off", channel, pitch: event.noteNumber }, toTick(event.tick));
  };
  for (const event of events) {
    switch (event.type) {
      case "noteOn":
        if (event.velocity === 0) {
          release(event);
          break;
        }
        firstNoteTick ??= event.tick;
        held.set(event.noteNumber, (held.get(event.noteNumber) ?? 0) + 1);
        recorder.input({ kind: "on", channel, pitch: event.noteNumber, velocity: event.velocity }, toTick(event.tick));
        break;
      case "noteOff":
        release(event);
        break;
      case "programChange":
        if (firstNoteTick !== undefined && program !== event.programNumber) warnings.add("轨道内音色变化未自动应用，使用首个音符的音色。");
        if (firstNoteTick === undefined) program = event.programNumber;
        break;
      case "controller":
        if (event.controllerType === 64) {
          warnings.add("CC64 延音踏板已合并到音符时长。");
          recorder.input({ kind: "sustain", channel, value: event.value }, toTick(event.tick));
        } else if ((firstNoteTick === undefined || event.tick === firstNoteTick) && event.controllerType === 7) {
          volume = event.value / 127;
        } else if ((firstNoteTick === undefined || event.tick === firstNoteTick) && event.controllerType === 10) {
          pan = (event.value - 64) / (event.value < 64 ? 64 : 63);
        } else if ((firstNoteTick === undefined || event.tick === firstNoteTick) && event.controllerType === 91) {
          reverb = event.value / 127;
        } else {
          warnings.add("未导入控制器 CC" + event.controllerType + " 的变化或自动化。");
        }
        break;
      case "pitchBend":
        warnings.add("未导入弯音。");
        break;
      case "noteAftertouch":
      case "channelAftertouch":
        warnings.add("未导入触后压力。");
        break;
    }
  }
  if (Array.from(held.values()).some((count) => count > 0)) warnings.add("缺少 Note Off 的音符已结束于原轨道末尾。");
  const gmPreset = channel === 9 ? undefined : gmPresets.get(program);
  return {
    instrument: gmPreset?.instrument ?? instrumentFor(program, channel, warnings),
    preset: gmPreset?.preset,
    notes: recorder.finish(toTick(terminalTick)),
    volume, pan, reverb,
  };
}

export function importMidi(bytes: ArrayBuffer): { project: Project; warnings: string[] } {
  const data = new Uint8Array(bytes);
  if (data.length < 14 || new TextDecoder().decode(data.subarray(0, 4)) !== "MThd") {
    throw new Error("请选择标准 .mid MIDI 文件");
  }
  let parsed: ReturnType<typeof parseFile>;
  try {
    parsed = parseFile(data);
  } catch {
    throw new Error("MIDI 文件损坏或格式不受支持");
  }
  const { format, ticksPerBeat } = parsed.header;
  if (format !== 0 && format !== 1) throw new Error("文件使用独立序列（MIDI 格式 2），请选择格式 0 或 1。");
  if (!ticksPerBeat) throw new Error("无法导入以 SMPTE 帧为单位的文件，请先转换为 PPQ 格式。");
  if (!parsed.tracks.length || parsed.tracks.length !== parsed.header.numTracks) throw new Error("MIDI 文件的轨道不完整。");

  const tracks = parsed.tracks.map(absoluteTrack);
  const warnings = new Set<string>();
  const { bpm, toTick } = timing(tracks, ticksPerBeat, warnings);
  const titleEvent = tracks[0].find((event) => event.type === "trackName");
  const project = createProject(readName(titleEvent?.text) || "导入的 MIDI");
  project.bpm = bpm;
  project.tracks = [];
  tracks.forEach((events, index) => {
    const trackName = readName(events.find((event) => event.type === "trackName")?.text);
    const hasVoiceLanes = events.some(isVoiceLaneMarker);
    const byChannel = new Map<number, ChannelEvent[]>();
    for (const event of events) {
      if (isVoiceLaneMarker(event)) continue;
      if ("channel" in event && !("meta" in event)) {
        if (event.type === "channelPrefix") {
          warnings.add("未保留 " + unsupportedMeta.channelPrefix + "。");
          continue;
        }
        const channelEvents = byChannel.get(event.channel) ?? [];
        channelEvents.push(event);
        byChannel.set(event.channel, channelEvents);
      } else if (event.type === "timeSignature" && (event.numerator !== 4 || event.denominator !== 4)) {
        warnings.add("原拍号变更为 4/4，保留音符时间。");
      } else {
        const label = unsupportedMeta[event.type];
        if (label) warnings.add("未保留 " + label + "。");
      }
    }
    if (format === 1 && index === 0 && byChannel.size === 0) return;
    if (byChannel.size === 0) byChannel.set(0, []);
    const parts = Array.from(byChannel, ([channel, channelEvents]) => ({
      ...readPart(channelEvents, channel, events.at(-1)?.tick ?? 0, toTick, warnings),
      channel,
    }));
    const first = parts[0];
    const compatible = parts.every((part) =>
      part.instrument === first.instrument && part.preset === first.preset &&
        part.volume === first.volume && part.pan === first.pan && part.reverb === first.reverb,
    );
    if (hasVoiceLanes && compatible && parts.length > 1) {
      first.notes = parts.flatMap((part) => part.notes).sort((a, b) => a.start - b.start);
      parts.length = 1;
    }
    if (parts.length > 1) warnings.add("含多个 MIDI 通道的原始轨道已拆为独立轨道。");
    for (const part of parts) {
      const track = createTrack(project.tracks.length, part.instrument);
      track.preset = part.preset;
      track.notes = part.notes;
      track.volume = part.volume ?? track.volume;
      track.pan = part.pan ?? track.pan;
      track.reverb = part.reverb ?? track.reverb;
      if (trackName) track.name = parts.length > 1 ? trackName + " · Ch " + (part.channel + 1) : trackName;
      project.tracks.push(track);
    }
  });
  if (!project.tracks.length) project.tracks.push(createTrack(0));
  let ending = BAR * 4;
  for (const track of project.tracks) for (const note of track.notes) ending = Math.max(ending, note.start + note.duration);
  project.loop.end = Math.min(MAX_TICK, Math.ceil(ending / BAR) * BAR);
  return { project, warnings: Array.from(warnings) };
}

type Lane = { channel: number; notes: Note[]; last: Map<number, Note> };

function allocateLanes(project: Project): { groups: Lane[][]; ambiguous: boolean } {
  const preferred = project.tracks.filter((track) => track.instrument !== "drums").length;
  const unused = melodicChannels.slice(Math.min(melodicChannels.length, preferred));
  let primary = 0;
  let ambiguous = false;
  const groups = project.tracks.map((track) => {
    const channel = track.instrument === "drums" ? 9 : melodicChannels[primary++ % melodicChannels.length];
    const base: Lane = { channel, notes: [], last: new Map() };
    const lanes = [base];
    for (const note of track.notes.slice().sort((a, b) => a.start - b.start)) {
      const end = note.start + note.duration;
      let lane = lanes.find(({ last }) => {
        const previous = last.get(note.pitch);
        if (!previous) return true;
        const previousEnd = previous.start + previous.duration;
        return end >= previousEnd && (note.start !== previous.start || end === previousEnd);
      });
      if (!lane && track.instrument !== "drums" && unused.length) {
        lane = { channel: unused.shift()!, notes: [], last: new Map() };
        lanes.push(lane);
      }
      if (!lane) {
        ambiguous = true;
        lane = base;
      }
      lane.notes.push(note);
      const previous = lane.last.get(note.pitch);
      if (!previous || end >= previous.start + previous.duration) lane.last.set(note.pitch, note);
    }
    return lanes;
  });
  return { groups, ambiguous };
}

export function midiExportWarnings(project: Project): string[] {
  const warnings: string[] = [];
  if (project.tracks.some((track) => track.muted || track.solo)) warnings.push("MIDI 文件导出所有音符，静音与独奏只随工程或 WAV 保留。");
  if (project.tracks.some((track) => track.preset || track.effects)) {
    warnings.push("自定义音色和效果使用通用 MIDI 音色近似。完整音色与效果随 WAV 或工程保留。");
  }
  if (allocateLanes(project).ambiguous) {
    warnings.push("没有可用的独立 MIDI 通道，同轨同音高的嵌套音符可能配对为不同的时长。");
  }
  if (project.tracks.filter((track) => track.instrument !== "drums").length > melodicChannels.length) {
    warnings.push("旋律轨多于 15 条，部分轨道共用 MIDI 通道，外部 MIDI 音源的音色可能受影响。");
  }
  if (project.tracks.filter((track) => track.instrument === "drums").length > 1) {
    warnings.push("标准鼓组轨道共用 MIDI 通道 10。");
  }
  return warnings;
}

function normalizedByte(value: number): number {
  // Tone.js writes Math.floor(value * 127). A small epsilon protects integer precision after division.
  return Math.min(1, (Math.min(127, Math.max(0, Math.round(value))) + 0.000001) / 127);
}

export function exportMidi(project: Project): Uint8Array<ArrayBuffer> {
  const midi = new Midi();
  const tempo = 60_000_000 / (Math.round(60_000_000 / project.bpm) + 0.25);
  midi.header.fromJSON({
    ...midi.header.toJSON(),
    ppq: PPQ,
    name: midiName(project.name),
    tempos: [{ bpm: tempo, ticks: 0 }],
    timeSignatures: [{ ticks: 0, timeSignature: [4, 4] }],
  });
  const { groups } = allocateLanes(project);
  groups.forEach((lanes, index) => {
    const source = project.tracks[index];
    for (const lane of lanes) {
      const track = midi.addTrack();
      track.name = midiName(source.name);
      track.channel = lane.channel;
      track.instrument.number = (source.instrument === "drums" ? undefined : presetPrograms.get(source.preset ?? "")) ?? programs[source.instrument];
      track.addCC({ number: 7, ticks: 0, value: normalizedByte(source.volume * 127) });
      track.addCC({ number: 10, ticks: 0, value: normalizedByte(64 + source.pan * (source.pan < 0 ? 64 : 63)) });
      track.addCC({ number: 91, ticks: 0, value: normalizedByte(source.reverb * 127) });
      for (const note of lane.notes) {
        track.addNote({
          midi: note.pitch, ticks: note.start, durationTicks: note.duration,
          velocity: normalizedByte(note.velocity), noteOffVelocity: 0,
        });
      }
    }
  });
  const bytes = midi.toArray();
  if (groups.every((lanes) => lanes.length === 1)) return Uint8Array.from(bytes);
  const file = parseFile(bytes);
  let offset = 1;
  const tracks = groups.map((lanes) => {
    const channels = file.tracks.slice(offset, offset + lanes.length);
    offset += lanes.length;
    if (lanes.length === 1) return channels[0];
    const combined: AbsoluteEvent[] = [
      { type: "sequencerSpecific", deltaTime: 0, tick: 0, data: voiceLaneMarker },
      ...channels.flatMap((channel, index) => absoluteTrack(channel)
        .filter((event) => event.type !== "endOfTrack" && (index === 0 || event.type !== "trackName"))),
    ];
    combined.sort((a, b) => a.tick - b.tick);
    const end = combined.at(-1)?.tick ?? 0;
    combined.push({ type: "endOfTrack", deltaTime: 0, tick: end });
    let previous = 0;
    return combined.map((event) => {
      const deltaTime = event.tick - previous;
      previous = event.tick;
      return { ...event, deltaTime };
    });
  });
  return Uint8Array.from(writeFile({
    header: { ...file.header, numTracks: tracks.length + 1 },
    tracks: [file.tracks[0], ...tracks],
  }));
}
