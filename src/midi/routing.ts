import type { Project, Track } from '../project/model';
import type { InputEvent } from '../project/recording';

export type InputSource = 'hardware' | 'screen';
export const SCREEN_CHANNEL = 16;
export const QUICK_AUDITION_CHANNEL = 17;
export const TEST_CHANNEL = 18;
const padChannel = 32;

export const padPitches = { 'pad-kick': 36, 'pad-snare': 38, 'pad-hat': 42 } as const;
export const padLabels = { 'pad-kick': '底鼓', 'pad-snare': '军鼓', 'pad-hat': '踩镲' } as const;
export type PadTarget = keyof typeof padPitches;

export function isPadTarget(value: string | null | undefined): value is PadTarget {
  return value === 'pad-kick' || value === 'pad-snare' || value === 'pad-hat';
}

export function drumTrack(project: Project, setting: string): Track | undefined {
  return project.tracks.find(track => track.instrument === 'drums' && (setting === 'auto' || track.id === setting));
}

export interface RoutedInput {
  trackId: string;
  event: InputEvent;
  monitor: boolean;
}

type Voice = { trackId: string; pitch: number; channel: number; pad: boolean };
type Held = { source: InputSource; voices: (Voice | null)[] };
type Pedal = { source: InputSource; channel: number; value: number; tracks: Set<string> };

function outputChannel(source: InputSource, channel: number): number {
  return source === 'screen' ? SCREEN_CHANNEL : channel;
}

function noteOff(voice: Voice, monitor = true): RoutedInput {
  return { trackId: voice.trackId, event: { kind: 'off', channel: voice.channel, pitch: voice.pitch }, monitor };
}

function pedalTo(pedal: Pedal, trackId: string, value: number, monitor = true): RoutedInput {
  return { trackId, event: { kind: 'sustain', channel: pedal.channel, value }, monitor };
}

/**
 * Retains the original destination until release, even if the selected track,
 * Pad route or MIDI Learn mapping changes while a physical key is held.
 */
export class InputRouter {
  private readonly held = new Map<string, Held>();
  private readonly pedals = new Map<string, Pedal>();

  route(event: InputEvent, source: InputSource, fallback: string, pad?: { trackId?: string; pitch: number }): RoutedInput[] {
    const channel = outputChannel(source, event.channel);
    const channelKey = source + ':' + channel;
    const pedal = this.pedals.get(channelKey);
    if (event.kind === 'sustain') {
      const setting = pedal ?? { source, channel, value: 0, tracks: new Set<string>() };
      setting.value = event.value;
      setting.tracks.add(fallback);
      for (const entry of this.held.values()) {
        if (entry.source !== source) continue;
        for (const voice of entry.voices) {
          if (voice && !voice.pad && voice.channel === channel) setting.tracks.add(voice.trackId);
        }
      }
      if (event.value >= 64) this.pedals.set(channelKey, setting);
      else this.pedals.delete(channelKey);
      return Array.from(setting.tracks, (trackId, index) => pedalTo(setting, trackId, event.value, index === 0));
    }
    const key = channelKey + ':' + event.pitch;
    const held = this.held.get(key) ?? { source, voices: [] };
    if (event.kind === 'off' || event.velocity === 0) {
      const voice = held.voices.shift();
      if (!held.voices.length) this.held.delete(key);
      if (!voice) return [];
      // The live engine retriggers a repeated pitch; releasing the older
      // occurrence must not cut the latest attack. Recording still sees each off.
      const repeated = held.voices.some(other => other?.channel === voice.channel && other.pitch === voice.pitch);
      return [noteOff(voice, !repeated)];
    }
    const voice: Voice | null = pad
      ? pad.trackId ? { trackId: pad.trackId, channel: padChannel + event.channel, pitch: pad.pitch, pad: true } : null
      : { trackId: fallback, channel, pitch: event.pitch, pad: false };
    held.voices.push(voice);
    this.held.set(key, held);
    if (!voice) return [];
    const output: RoutedInput[] = [];
    if (pedal && !voice.pad) {
      pedal.tracks.add(voice.trackId);
      // A newly started recorder or audio context can inherit a held pedal.
      output.push(pedalTo(pedal, voice.trackId, pedal.value));
    }
    output.push({ trackId: voice.trackId, event: { ...event, channel: voice.channel, pitch: voice.pitch }, monitor: true });
    return output;
  }

  activePitches(trackId: string): number[] {
    const pitches = new Set<number>();
    for (const { voices } of this.held.values()) {
      for (const voice of voices) if (voice?.trackId === trackId) pitches.add(voice.pitch);
    }
    return Array.from(pitches);
  }

  release(source?: InputSource): RoutedInput[] {
    const output: RoutedInput[] = [];
    for (const [key, pedal] of this.pedals) {
      if (source && source !== pedal.source) continue;
      this.pedals.delete(key);
      for (const track of pedal.tracks) output.push(pedalTo(pedal, track, 0));
    }
    for (const [key, entry] of this.held) {
      if (source && source !== entry.source) continue;
      this.held.delete(key);
      for (const voice of entry.voices) if (voice) output.push(noteOff(voice));
    }
    return output;
  }
}
