import type { Project, Track } from "../project/model";
import { effectiveEffects, presetById } from "../project/instrument-presets";
import { TrackProcessor } from "./effects";
import type { StudioSamples } from "./samples";
import { startVoice, type Samples, type Voice } from "./voices";

interface Channel {
  track: Track;
  processor: TrackProcessor;
  fader: GainNode;
  pan: StereoPannerNode;
  send: GainNode;
  meter?: AnalyserNode;
}

function impulse(context: BaseAudioContext): AudioBuffer {
  const length = Math.round(context.sampleRate * 1.45);
  const buffer = context.createBuffer(2, length, context.sampleRate);
  let seed = 21947;
  for (let channel = 0; channel < 2; channel++) {
    const data = buffer.getChannelData(channel);
    const preDelay = Math.floor((.017 + channel * .007) * context.sampleRate);
    let filtered = 0;
    for (let index = preDelay; index < length; index++) {
      seed = (Math.imul(1664525, seed) + 1013904223) | 0;
      filtered = .63 * filtered + .37 * seed / 2147483648;
      data[index] = filtered * (1 - index / length) ** 3.4;
    }
  }
  return buffer;
}

function makeMeter(context: BaseAudioContext): AnalyserNode {
  const meter = context.createAnalyser();
  meter.fftSize = 512;
  return meter;
}

export class AudioGraph {
  private readonly master: GainNode;
  private readonly reverb: ConvolverNode;
  private readonly wet: GainNode;
  private readonly limiter: DynamicsCompressorNode;
  private readonly masterMeter?: AnalyserNode;
  private readonly channels = new Map<string, Channel>();
  private readonly measurement = new Float32Array(512);

  constructor(readonly context: BaseAudioContext, private readonly meters: boolean, limitMaster = true) {
    const destination = context.destination;
    this.master = context.createGain();
    this.reverb = context.createConvolver();
    this.reverb.buffer = impulse(context);
    this.wet = context.createGain();
    this.wet.gain.value = .50;
    this.reverb.connect(this.wet).connect(this.master);
    const limiter = context.createDynamicsCompressor();
    this.limiter = limiter;
    limiter.threshold.value = limitMaster ? -12 : 0;
    limiter.knee.value = 14;
    limiter.ratio.value = limitMaster ? 8 : 1;
    limiter.attack.value = .008;
    limiter.release.value = .11;
    const output = this.master.connect(limiter);
    if (meters) {
      this.masterMeter = makeMeter(context);
      output.connect(this.masterMeter).connect(destination);
    } else output.connect(destination);
  }

  sync(project: Project): void {
    const anySolo = project.tracks.some(track => track.solo);
    const at = this.context.currentTime;
    const ids = new Set(project.tracks.map(track => track.id));
    for (const [id, channel] of this.channels) {
      if (!ids.has(id)) {
        this.disconnect(channel);
        this.channels.delete(id);
      }
    }
    const volume = project.masterVolume ** 1.3;
    if (this.meters) this.master.gain.setTargetAtTime(volume, at, .013);
    else this.master.gain.value = volume;
    for (const track of project.tracks) {
      const existing = this.channels.get(track.id);
      const channel = existing ?? this.connect(track);
      this.channels.set(track.id, channel);
      channel.track = track;
      const preset = presetById(track.preset);
      channel.processor.sync(effectiveEffects(track), project.bpm, Boolean(existing) && this.meters,
        preset?.instrument === track.instrument ? preset : undefined);
      const audible = !track.muted && (!anySolo || track.solo);
      const fader = audible ? track.volume ** 1.22 : 0;
      if (existing && this.meters) {
        channel.fader.gain.setTargetAtTime(fader, at, .013);
        channel.pan.pan.setTargetAtTime(track.pan, at, .018);
        channel.send.gain.setTargetAtTime(track.reverb, at, .018);
      } else {
        channel.fader.gain.value = fader;
        channel.pan.pan.value = track.pan;
        channel.send.gain.value = track.reverb;
      }
    }
  }

  play(trackId: string, pitch: number, velocity: number, at: number, samples: Samples, studio: StudioSamples = []): Voice | null {
    const channel = this.channels.get(trackId);
    if (!channel) return null;
    const preset = presetById(channel.track.preset);
    return startVoice(this.context, channel.processor.input, channel.track.instrument, pitch, velocity, at, samples,
      preset?.instrument === channel.track.instrument ? preset.id : undefined, studio);
  }

  click(accented: boolean, at: number): Voice {
    const oscillator = this.context.createOscillator();
    const envelope = this.context.createGain();
    const end = at + (accented ? .095 : .064);
    let ended = false;
    const voice: Voice = {
      release() { /* The click has a fixed envelope. */ },
      cut(time) {
        if (ended || time + .01 >= end) return;
        envelope.gain.cancelScheduledValues(time);
        envelope.gain.setValueAtTime(0, time);
        oscillator.stop(time + .01);
      },
    };
    oscillator.type = "sine";
    oscillator.frequency.value = accented ? 1540 : 1030;
    envelope.gain.value = 0;
    envelope.gain.setValueAtTime(0, at);
    envelope.gain.linearRampToValueAtTime(accented ? .25 : .14, at + .002);
    envelope.gain.exponentialRampToValueAtTime(.0001, end);
    oscillator.connect(envelope).connect(this.master);
    oscillator.start(at);
    oscillator.stop(end + .005);
    oscillator.onended = () => {
      ended = true;
      oscillator.disconnect();
      envelope.disconnect();
      voice.onEnd?.();
    };
    return voice;
  }

  peak(trackId?: string): number {
    const meter = trackId ? this.channels.get(trackId)?.meter : this.masterMeter;
    if (!meter) return 0;
    meter.getFloatTimeDomainData(this.measurement);
    let peak = 0;
    for (const sample of this.measurement) peak = Math.max(peak, Math.abs(sample));
    return Math.min(1, peak);
  }

  dispose() {
    for (const channel of this.channels.values()) this.disconnect(channel);
    this.channels.clear();
    this.master.disconnect();
    this.reverb.disconnect();
    this.wet.disconnect();
    this.limiter.disconnect();
    this.masterMeter?.disconnect();
  }

  private connect(track: Track): Channel {
    const processor = new TrackProcessor(this.context);
    const fader = this.context.createGain();
    const pan = this.context.createStereoPanner();
    const send = this.context.createGain();
    const meter = this.meters ? makeMeter(this.context) : undefined;
    processor.output.connect(fader).connect(pan);
    pan.connect(send).connect(this.reverb);
    if (meter) pan.connect(meter).connect(this.master);
    else pan.connect(this.master);
    return { track, processor, fader, pan, send, meter };
  }

  private disconnect(channel: Channel): void {
    channel.processor.dispose();
    channel.fader.disconnect();
    channel.pan.disconnect();
    channel.send.disconnect();
    channel.meter?.disconnect();
  }
}
