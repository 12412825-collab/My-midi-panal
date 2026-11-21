import type { InstrumentPreset, TrackEffects } from "../project/instrument-presets";

const saturation = Float32Array.from({ length: 2049 }, (_, index) =>
  Math.tanh((index / 1024 - 1) * 1.85) / Math.tanh(1.85));

function change(param: AudioParam, value: number, time: number, smooth: boolean): void {
  if (!smooth) param.value = value;
  else param.setTargetAtTime(value, time, .022);
}

/** Track tone, dynamics and time effects shared by both render contexts. */
export class TrackProcessor {
  readonly input: BiquadFilterNode;
  readonly output: GainNode;
  private readonly warmth: BiquadFilterNode;
  private readonly dry: GainNode;
  private readonly gainBeforeClip: GainNode;
  private readonly saturator: WaveShaperNode;
  private readonly driven: GainNode;
  private readonly dynamics: DynamicsCompressorNode;
  private readonly cabinetLow: BiquadFilterNode;
  private readonly cabinetHigh: BiquadFilterNode;
  private readonly trim: GainNode;
  private readonly chorusMix: GainNode;
  private readonly delay: DelayNode;
  private readonly echo: GainNode;
  private readonly feedback: GainNode;
  private readonly extraNodes: AudioNode[] = [];
  private chorusWet?: GainNode;
  private modulator?: OscillatorNode;

  constructor(private readonly context: BaseAudioContext) {
    this.input = context.createBiquadFilter();
    this.input.type = "lowpass";
    this.input.Q.value = .22;
    this.warmth = context.createBiquadFilter();
    this.warmth.type = "lowshelf";
    this.warmth.frequency.value = 440;
    this.input.connect(this.warmth);

    this.dry = context.createGain();
    this.gainBeforeClip = context.createGain();
    this.saturator = context.createWaveShaper();
    this.saturator.curve = saturation;
    this.saturator.oversample = "2x";
    this.driven = context.createGain();
    this.dynamics = context.createDynamicsCompressor();
    this.dynamics.attack.value = .008;
    this.dynamics.release.value = .14;
    this.dynamics.knee.value = 12;
    this.warmth.connect(this.dry).connect(this.dynamics);
    this.warmth.connect(this.gainBeforeClip).connect(this.saturator).connect(this.driven).connect(this.dynamics);

    this.cabinetLow = context.createBiquadFilter();
    this.cabinetLow.type = "highpass";
    this.cabinetLow.Q.value = .61;
    this.cabinetHigh = context.createBiquadFilter();
    this.cabinetHigh.type = "lowpass";
    this.cabinetHigh.Q.value = .57;
    this.chorusMix = context.createGain();
    this.dynamics.connect(this.cabinetLow).connect(this.cabinetHigh).connect(this.chorusMix);
    this.delay = context.createDelay(3);
    this.echo = context.createGain();
    const damping = context.createBiquadFilter();
    damping.type = "lowpass";
    damping.frequency.value = 2800;
    damping.Q.value = .22;
    this.feedback = context.createGain();
    this.output = context.createGain();
    this.trim = context.createGain();
    this.trim.connect(this.output);
    this.chorusMix.connect(this.trim);
    this.chorusMix.connect(this.delay).connect(damping);
    damping.connect(this.echo).connect(this.trim);
    damping.connect(this.feedback).connect(this.delay);
    this.extraNodes.push(damping);
  }

  sync(effects: Required<TrackEffects>, bpm: number, smooth: boolean, preset?: InstrumentPreset): void {
    const at = this.context.currentTime;
    change(this.input.frequency, Math.min(this.context.sampleRate * .46, 630 * 32 ** effects.tone), at, smooth);
    change(this.warmth.gain, effects.warmth * 4.5, at, smooth);
    change(this.dry.gain, 1 - effects.drive * .85, at, smooth);
    change(this.gainBeforeClip.gain, 1 + effects.drive ** 1.35 * 22, at, smooth);
    change(this.driven.gain, effects.drive * .60, at, smooth);
    change(this.dynamics.threshold, -1 - effects.dynamics * 27, at, smooth);
    change(this.dynamics.ratio, 1 + effects.dynamics * 7, at, smooth);
    const guitar = preset?.id.endsWith("-guitar");
    const cabinetTop = preset?.id === "fuzz-guitar" ? 4950 : preset?.id === "overdrive-guitar" ? 5350 : 7200;
    change(this.cabinetLow.frequency, guitar ? 91 : 12, at, smooth);
    change(this.cabinetHigh.frequency, Math.min(this.context.sampleRate * .49, guitar ? cabinetTop : 22000), at, smooth);
    change(this.trim.gain, 10 ** ((preset?.trimDb ?? 0) / 20), at, smooth);
    if (effects.chorus && !this.modulator) this.createChorus();
    if (this.chorusWet) change(this.chorusWet.gain, effects.chorus * .47, at, smooth);
    change(this.delay.delayTime, 45 / bpm, at, smooth);
    change(this.echo.gain, effects.delay * .32, at, smooth);
    change(this.feedback.gain, effects.delay * .34, at, smooth);
  }

  dispose(): void {
    this.modulator?.stop();
    this.modulator?.disconnect();
    for (const node of [this.input, this.warmth, this.dry, this.gainBeforeClip, this.saturator,
      this.driven, this.dynamics, this.cabinetLow, this.cabinetHigh, this.chorusMix, this.delay, this.echo, this.feedback, this.trim,
      this.output, ...this.extraNodes]) node.disconnect();
  }

  private createChorus(): void {
    const { context } = this;
    const lfo = context.createOscillator();
    lfo.frequency.value = .41;
    const wet = context.createGain();
    wet.gain.value = 0;
    wet.connect(this.chorusMix);
    this.chorusWet = wet;
    this.extraNodes.push(wet);
    for (const side of [-1, 1]) {
      const delay = context.createDelay(.075);
      delay.delayTime.value = .020 + side * .005;
      const mod = context.createGain();
      mod.gain.value = side * .006;
      const pan = context.createStereoPanner();
      pan.pan.value = side * .86;
      const mix = context.createGain();
      mix.gain.value = .61;
      lfo.connect(mod).connect(delay.delayTime);
      this.cabinetHigh.connect(delay).connect(pan).connect(mix).connect(wet);
      this.extraNodes.push(delay, mod, pan, mix);
    }
    lfo.start();
    this.modulator = lfo;
  }
}
