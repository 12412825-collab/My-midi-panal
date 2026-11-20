import { MAX_TICK, type Note } from "./model";

export type InputEvent =
  | { kind: "on"; channel: number; pitch: number; velocity: number }
  | { kind: "off"; channel: number; pitch: number }
  | { kind: "sustain"; channel: number; value: number };

export function parseMidi(bytes: ArrayLike<number>): InputEvent | null {
  if (bytes.length !== 3) return null;
  const [status, data, value] = [bytes[0], bytes[1], bytes[2]];
  if (
    !Number.isInteger(status) || status < 128 || status >= 240 ||
    !Number.isInteger(data) || data < 0 || data > 127 ||
    !Number.isInteger(value) || value < 0 || value > 127
  ) return null;
  const channel = status & 15;
  switch (status & 0xf0) {
    case 0x80:
      return { kind: "off", channel, pitch: data };
    case 0x90:
      return value === 0 ? { kind: "off", channel, pitch: data } : { kind: "on", channel, pitch: data, velocity: value };
    case 0xb0:
      return data === 64 ? { kind: "sustain", channel, value } : null;
    default:
      return null;
  }
}

type OpenNote = Omit<Note, "duration">;

function closeNote(note: OpenNote, tick: number): Note {
  return { ...note, duration: Math.max(1, Math.min(MAX_TICK, Math.round(tick)) - note.start) };
}

export class RecordingEngine {
  private held = new Map<number, OpenNote[]>();
  private sustained = new Map<number, OpenNote[]>();
  private pedal = new Set<number>();
  private notes: Note[] = [];

  input(event: InputEvent, tick: number): void {
    tick = Math.max(0, Math.min(event.kind === "on" ? MAX_TICK - 1 : MAX_TICK, Math.round(tick)));
    if (event.kind === "sustain") {
      if (event.value >= 64) {
        this.pedal.add(event.channel);
      } else {
        this.pedal.delete(event.channel);
        for (const note of this.sustained.get(event.channel) ?? []) this.notes.push(closeNote(note, tick));
        this.sustained.delete(event.channel);
      }
      return;
    }
    const key = event.channel * 128 + event.pitch;
    if (event.kind === "on") {
      const note = { id: crypto.randomUUID(), pitch: event.pitch, start: tick, velocity: event.velocity };
      const queue = this.held.get(key) ?? [];
      queue.push(note);
      this.held.set(key, queue);
      return;
    }
    const queue = this.held.get(key);
    const note = queue?.shift();
    if (!note) return;
    if (queue?.length === 0) this.held.delete(key);
    if (this.pedal.has(event.channel)) {
      const waiting = this.sustained.get(event.channel) ?? [];
      waiting.push(note);
      this.sustained.set(event.channel, waiting);
    } else this.notes.push(closeNote(note, tick));
  }

  preview(tick: number): Note[] {
    const notes = this.notes.slice();
    for (const queues of [this.held.values(), this.sustained.values()]) {
      for (const queue of queues) {
        for (const note of queue) notes.push(closeNote(note, tick));
      }
    }
    return notes.sort((a, b) => a.start - b.start);
  }

  finish(tick: number): Note[] {
    const notes = this.preview(tick);
    this.notes = [];
    this.held.clear();
    this.sustained.clear();
    this.pedal.clear();
    return notes;
  }
}
