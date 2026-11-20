import { BAR, PPQ, projectEnd, tickToSeconds, type Project } from "../project/model";
import type { AudioEngine } from "./engine";

const lookAhead = .115;

export interface StartOptions {
  position: number;
  metronome: boolean;
  countIn: boolean;
  record: boolean;
  onEnd?: () => void;
}

type ScheduledEvent =
  | { kind: "note"; tick: number; trackId: string; duration: number; pitch: number; velocity: number }
  | { kind: "click"; tick: number; accent: boolean };

export function compileSegment(project: Project, start: number, end: number, metronome: boolean): ScheduledEvent[] {
  const events: ScheduledEvent[] = [];
  for (const track of project.tracks) {
    for (const note of track.notes) {
      const attack = Math.max(start, note.start);
      const duration = Math.min(end, note.start + note.duration) - attack;
      if (duration > 0) {
        events.push({ kind: "note", tick: attack - start, trackId: track.id, duration, pitch: note.pitch, velocity: note.velocity });
      }
    }
  }
  if (metronome) {
    for (let beat = Math.ceil(start / PPQ) * PPQ; beat < end; beat += PPQ) {
      events.push({ kind: "click", tick: beat - start, accent: beat % BAR === 0 });
    }
  }
  return events.sort((a, b) => a.tick - b.tick);
}

type SchedulerAudio = Pick<AudioEngine,
  "unlock" | "sync" | "now" | "observeClock" | "scheduleNote" | "scheduleClick" | "cancelSchedule" | "panic">;

interface Run {
  origin: number;
  initial: number;
  secondsPerTick: number;
  countTicks: number;
  end: number;
  loop: { start: number; end: number } | null;
  initialEvents: ScheduledEvent[];
  repeatedEvents: ScheduledEvent[];
  repetitions: number;
  eventIndex: number;
  nextClick: number;
  onEnd?: () => void;
}

export class PlaybackScheduler {
  private run: Run | null = null;
  private detach: (() => void) | null = null;
  private stoppedPosition = 0;
  private generation = 0;

  constructor(private readonly engine: SchedulerAudio) {}

  get position(): number {
    const run = this.run;
    if (!run) return this.stoppedPosition;
    const elapsed = Math.max(0, this.elapsed(run) - run.countTicks);
    const current = run.initial + elapsed;
    if (run.loop && current >= run.loop.end) {
      const length = run.loop.end - run.loop.start;
      return run.loop.start + (current - run.loop.end) % length;
    }
    return Math.min(run.end, current);
  }

  get countingIn(): boolean {
    return this.run !== null && this.run.countTicks > 0 && this.elapsed(this.run) < this.run.countTicks;
  }

  async start(project: Project, options: StartOptions): Promise<void> {
    this.clearSchedule(false);
    const generation = this.generation;
    const end = projectEnd(project);
    this.stoppedPosition = Math.max(0, options.position);
    await this.engine.unlock();
    if (this.generation !== generation) return;
    this.engine.sync(project);
    const { enabled, start, end: loopEnd } = project.loop;
    const loop = !options.record && enabled && loopEnd - start >= PPQ / 4 ? { start, end: loopEnd } : null;
    const requested = this.stoppedPosition;
    const initial = loop ? requested >= loop.start && requested < loop.end ? requested : loop.start
      : !options.record && requested >= end ? 0 : requested;
    const countTicks = options.record && options.countIn ? BAR : 0;
    const countIn: ScheduledEvent[] = Array.from({ length: countTicks / PPQ },
      (_, beat) => ({ kind: "click", tick: beat * PPQ, accent: beat === 0 }));
    const initialEvents = countIn.concat(
      compileSegment(project, initial, loop?.end ?? end, options.metronome && !options.record)
        .map(event => ({ ...event, tick: event.tick + countTicks })),
    );
    this.run = {
      origin: this.engine.now + .055,
      initial,
      secondsPerTick: tickToSeconds(1, project.bpm),
      countTicks,
      end: loop?.end ?? (options.record ? Number.POSITIVE_INFINITY : end),
      loop,
      initialEvents,
      repeatedEvents: loop ? compileSegment(project, loop.start, loop.end, options.metronome) : [],
      repetitions: 0,
      eventIndex: 0,
      nextClick: options.record && options.metronome ? Math.ceil(initial / PPQ) * PPQ - initial + countTicks : Number.POSITIVE_INFINITY,
      onEnd: options.onEnd,
    };
    this.detach = this.engine.observeClock(() => this.pump());
    this.pump();
  }

  pause(): number {
    this.stoppedPosition = this.position;
    this.clearSchedule(true);
    return this.stoppedPosition;
  }

  stop(): void {
    this.stoppedPosition = 0;
    this.clearSchedule(true);
  }

  private clearSchedule(releaseLive: boolean): void {
    this.generation++;
    this.detach?.();
    this.detach = null;
    this.run = null;
    this.engine.cancelSchedule();
    if (releaseLive) this.engine.panic();
  }

  private elapsed(run: Run): number { return (this.engine.now - run.origin) / run.secondsPerTick; }

  private nextEvent(run: Run): ScheduledEvent | undefined {
    if (!run.repetitions) {
      const event = run.initialEvents[run.eventIndex];
      if (event) return event;
      if (!run.loop || !run.repeatedEvents.length) return undefined;
      run.repetitions = 1;
      run.eventIndex = 0;
    }
    const loop = run.loop;
    if (!loop) return undefined;
    if (run.eventIndex === run.repeatedEvents.length) {
      run.repetitions++;
      run.eventIndex = 0;
    }
    const event = run.repeatedEvents[run.eventIndex];
    const start = run.countTicks + loop.end - run.initial;
    const elapsedLoops = (run.repetitions - 1) * (loop.end - loop.start);
    return { ...event, tick: start + elapsedLoops + event.tick };
  }

  private pump(): void {
    const run = this.run;
    if (!run) return;
    const now = this.engine.now;
    const horizon = (now + lookAhead - run.origin) / run.secondsPerTick;
    const elapsed = this.elapsed(run);
    const earliest = elapsed - .15 / run.secondsPerTick;
    const loop = run.loop;
    if (loop && run.repeatedEvents.length) {
      const firstLoop = run.countTicks + loop.end - run.initial;
      const cycle = loop.end - loop.start;
      const nearLoop = Math.floor((earliest - firstLoop) / cycle);
      if (nearLoop > run.repetitions) {
        run.repetitions = nearLoop;
        run.eventIndex = 0;
      }
    }
    if (run.nextClick < earliest) run.nextClick += Math.ceil((earliest - run.nextClick) / PPQ) * PPQ;
    while (run.nextClick <= horizon) {
      const beat = run.initial + run.nextClick - run.countTicks;
      this.engine.scheduleClick(Math.round(beat) % BAR === 0, Math.max(now, run.origin + run.nextClick * run.secondsPerTick));
      run.nextClick += PPQ;
    }
    for (let event = this.nextEvent(run); event && event.tick <= horizon; event = this.nextEvent(run)) {
      run.eventIndex++;
      const due = run.origin + event.tick * run.secondsPerTick;
      if (event.kind === "click") {
        if (event.tick >= earliest) this.engine.scheduleClick(event.accent, Math.max(now, due));
      } else {
        const at = Math.max(now, due);
        const duration = due + event.duration * run.secondsPerTick - at;
        if (duration > .001) this.engine.scheduleNote(event.trackId, event.pitch, event.velocity, at, duration);
      }
    }
    if (!loop && elapsed >= run.end - run.initial + run.countTicks) {
      this.stoppedPosition = run.end;
      this.run = null;
      this.detach?.();
      this.detach = null;
      run.onEnd?.();
    }
  }
}
