export type TraceKind = 'note-on' | 'note-off' | 'cc' | 'sustain' | 'bend';

export interface MidiTrace {
  kind: TraceKind;
  channel: number;
  number?: number;
  value: number;
  time: number;
}

export interface TraceEntry extends MidiTrace { sequence: number; device: string }

export function readTrace(data: ArrayLike<number>, time: number): MidiTrace | undefined {
  if (data.length !== 3) return undefined;
  const [status, number, value] = [data[0], data[1], data[2]];
  if ([status, number, value].some(byte => !Number.isInteger(byte) || byte < 0) ||
    status > 255 || number > 127 || value > 127) return undefined;
  const channel = (status & 15) + 1;
  switch (status & 0xf0) {
    case 0x80: return { kind: 'note-off', channel, number, value, time };
    case 0x90: return { kind: value ? 'note-on' : 'note-off', channel, number, value, time };
    case 0xb0: return { kind: number === 64 ? 'sustain' : 'cc', channel, number, value, time };
    case 0xe0: return { kind: 'bend', channel, value: (value << 7) | number, time };
    default: return undefined;
  }
}
