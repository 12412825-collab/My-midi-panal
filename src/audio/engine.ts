// The Tone package entry point initializes a global destination and context on import.
// Import the pinned Context implementation so only unlock() opens a live context.
import { Context as ToneContext } from "tone/build/esm/core/context/Context.js";
import type { Project } from "../project/model";
import { AudioGraph } from "./mix";
import { loadStudioSamples, type StudioSamples } from "./samples";
import { loadPiano, type Samples, type Voice } from "./voices";

export type AudioInput =
  | { kind: "on"; channel: number; pitch: number; velocity: number }
  | { kind: "off"; channel: number; pitch: number }
  | { kind: "sustain"; channel: number; value: number };

type PlayingNote = { channel: number; trackId: string; voice: Voice };

export class AudioEngine {
  private context: ToneContext | null = null;
  private graph: AudioGraph | null = null;
  private project: Project | null = null;
  private wakePromise: Promise<void> | null = null;
  private samples: Samples = new Map();
  private studioSamples: StudioSamples = [];
  private readonly live = new Set<PlayingNote>();
  private readonly scheduled = new Set<Voice>();
  private readonly held = new Map<number, PlayingNote>();
  private readonly sustained = new Set<PlayingNote>();
  private readonly pedal = new Set<number>();
  private readonly bends = new Map<number, number>();
  private readonly modulation = new Map<number, number>();
  pianoSource: "loading" | "sampled" | "synthesized" = "loading";

  get running(): boolean { return this.context?.state === "running"; }
  get now(): number { return this.context?.immediate() ?? 0; }
  get contextState(): AudioContextState | "not-started" { return this.context?.state ?? "not-started"; }

  unlock(): Promise<void> {
    if (this.running) return Promise.resolve();
    if (this.wakePromise) return this.wakePromise;
    if (!this.context) {
      const native = new AudioContext({ latencyHint: "interactive" });
      const tone = new ToneContext({ context: native, clockSource: "worker", lookAhead: .12, updateInterval: .028 });
      this.context = tone;
      this.graph = new AudioGraph(native, true);
      if (this.project) this.graph.sync(this.project);
      void loadPiano(native).then(samples => {
        if (this.context !== tone) return;
        this.samples = samples;
        this.pianoSource = samples.size ? "sampled" : "synthesized";
      });
      void loadStudioSamples(native).then(samples => {
        if (this.context === tone) this.studioSamples = samples;
      });
    }
    const tone = this.context;
    let timer: ReturnType<typeof setTimeout> | undefined;
    this.wakePromise = Promise.race([
      tone.resume(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("浏览器没有启用声音，请点击试听重试。")), 2100);
      }),
    ]).then(() => {
      if (tone.state !== "running") throw new Error("声音输出尚未启动。");
    }).finally(() => {
      this.wakePromise = null;
      clearTimeout(timer);
    });
    return this.wakePromise;
  }

  sync(project: Project): void {
    this.project = project;
    this.graph?.sync(project);
    const activeIds = new Set(project.tracks.map(track => track.id));
    for (const note of this.live) {
      if (!activeIds.has(note.trackId)) note.voice.cut(this.now);
    }
  }

  input(trackId: string, event: AudioInput): void {
    if (!this.graph || !this.running) return;
    const at = this.now + .003;
    if (event.kind === "sustain") {
      const down = event.value >= 64;
      if (down) this.pedal.add(event.channel);
      else {
        this.pedal.delete(event.channel);
        for (const note of this.sustained) {
          if (note.channel !== event.channel) continue;
          this.sustained.delete(note);
          note.voice.release(at);
        }
      }
      return;
    }
    const key = event.channel * 128 + event.pitch;
    const releasing = event.kind === "off" || event.velocity <= 0;
    const previous = this.held.get(key);
    if (previous) {
      this.held.delete(key);
      if (releasing && this.pedal.has(event.channel)) this.sustained.add(previous);
      else previous.voice.release(at);
    }
    if (event.kind !== "on" || releasing) return;
    const voice = this.graph.play(trackId, event.pitch, event.velocity, at, this.samples, this.studioSamples);
    if (!voice) return;
    const bend = this.bends.get(event.channel);
    const modulation = this.modulation.get(event.channel);
    if (bend) voice.bend?.(bend, at);
    if (modulation) voice.modulate?.(modulation, at);
    const note: PlayingNote = { channel: event.channel, trackId, voice };
    if (this.live.size >= 64) this.live.values().next().value?.voice.cut(at);
    this.live.add(note);
    this.held.set(key, note);
    voice.onEnd = () => {
      this.live.delete(note);
      this.sustained.delete(note);
      if (this.held.get(key) === note) this.held.delete(key);
    };
  }

  pitchBend(channel: number, value: number): void {
    if (!Number.isFinite(value)) return;
    const cents = (Math.max(0, Math.min(16383, value)) - 8192) / 8192 * 200;
    if (cents) this.bends.set(channel, cents);
    else this.bends.delete(channel);
    const at = this.now + .003;
    for (const note of this.live) if (note.channel === channel) note.voice.bend?.(cents, at);
  }

  modulate(channel: number, value: number): void {
    if (!Number.isFinite(value)) return;
    const cents = Math.max(0, Math.min(127, value)) / 127 * 26;
    if (cents) this.modulation.set(channel, cents);
    else this.modulation.delete(channel);
    const at = this.now + .003;
    for (const note of this.live) if (note.channel === channel) note.voice.modulate?.(cents, at);
  }

  panic(): void {
    const at = this.now;
    for (const note of this.live) note.voice.cut(at);
    this.live.clear();
    this.held.clear();
    this.sustained.clear();
    this.pedal.clear();
    this.bends.clear();
    this.modulation.clear();
  }

  scheduleNote(trackId: string, pitch: number, velocity: number, at: number, duration: number): void {
    const voice = this.graph?.play(trackId, pitch, velocity, at, this.samples, this.studioSamples);
    if (!voice) return;
    voice.release(at + duration);
    this.trackScheduled(voice);
  }

  scheduleClick(accented: boolean, at: number): void {
    const voice = this.graph?.click(accented, at);
    if (voice) this.trackScheduled(voice);
  }

  cancelSchedule(): void {
    const at = this.now;
    for (const voice of this.scheduled) voice.cut(at);
    this.scheduled.clear();
  }

  observeClock(handler: () => void): () => void {
    const tone = this.context;
    tone?.on("tick", handler);
    return () => { tone?.off("tick", handler); };
  }

  peak(trackId?: string): number { return this.graph?.peak(trackId) ?? 0; }

  dispose(): void {
    this.panic();
    this.cancelSchedule();
    this.graph?.dispose();
    this.graph = null;
    const context = this.context;
    this.context = null;
    if (context) void context.close().catch(() => {}).finally(() => context.dispose());
    this.samples = new Map();
    this.studioSamples = [];
    this.pianoSource = "loading";
  }

  private trackScheduled(voice: Voice): void {
    this.scheduled.add(voice);
    voice.onEnd = () => this.scheduled.delete(voice);
  }
}
