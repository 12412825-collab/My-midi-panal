import type { Instrument } from "./model";

export interface TrackEffects {
  tone?: number;
  warmth?: number;
  chorus?: number;
  delay?: number;
  drive?: number;
  dynamics?: number;
}

type Effects = Required<TrackEffects>;

export interface InstrumentPreset {
  id: string;
  label: string;
  description: string;
  instrument: Instrument;
  defaults: TrackEffects;
  trimDb?: number;
}

const defaults: Effects = {
  tone: .88, warmth: 0, chorus: 0, delay: 0, drive: 0, dynamics: 0,
};

export const instrumentPresets: readonly InstrumentPreset[] = [
  { id: "studio-grand", label: "古典三角钢琴", description: "开阔而自然的 Yamaha C5 采样钢琴", instrument: "grand",
    defaults: { tone: .95, dynamics: .08 }, trimDb: 1.3 },
  { id: "jazz-grand", label: "爵士三角钢琴", description: "圆润触键与克制的低音，适合近距离爵士三重奏", instrument: "grand",
    defaults: { tone: .70, warmth: .21, dynamics: .13 }, trimDb: 1.0 },
  { id: "soft-grand", label: "柔音三角钢琴", description: "柔和琴槌、低亮度的独奏与和声", instrument: "grand",
    defaults: { tone: .60, warmth: .24, dynamics: .12 } },
  { id: "warm-ep", label: "Rhodes 风格电钢琴", description: "力度驱动的簧片敲击、金属泛音和轻合唱", instrument: "electric",
    defaults: { tone: .78, warmth: .18, chorus: .15, dynamics: .15 }, trimDb: 1.5 },
  { id: "jazz-ep", label: "爵士电钢琴", description: "清晰的音头与温和的箱体饱和", instrument: "electric",
    defaults: { tone: .71, warmth: .32, drive: .07, dynamics: .22 } },
  { id: "clean-guitar", label: "干净电吉他", description: "干声拾音器与轻度箱体，保留拨弦细节", instrument: "lead",
    defaults: { tone: .91, warmth: .09, chorus: 0, delay: 0, drive: .025, dynamics: .19 }, trimDb: .5 },
  { id: "chorus-guitar", label: "清音合唱吉他", description: "拾音器拨弦与宽立体声合唱，适合后朋分解和弦", instrument: "lead",
    defaults: { tone: .84, warmth: .07, chorus: .65, delay: .10, drive: .045, dynamics: .24 }, trimDb: -.7 },
  { id: "overdrive-guitar", label: "暖过载电吉他", description: "渐进软削波与中频箱体，保留音头和力度", instrument: "lead",
    defaults: { tone: .77, warmth: .14, chorus: .025, delay: .03, drive: .43, dynamics: .21 }, trimDb: -.9 },
  { id: "fuzz-guitar", label: "Shoegaze Fuzz 吉他", description: "宽厚的毛边、柔化的高频与延音层", instrument: "lead",
    defaults: { tone: .64, warmth: .15, chorus: .19, delay: .12, drive: .77, dynamics: .31 }, trimDb: -2.4 },
  { id: "muted-guitar", label: "闷音节奏吉他", description: "短促、干燥的切分拨弦", instrument: "lead",
    defaults: { tone: .79, warmth: .13, drive: .19, dynamics: .32 } },
  { id: "wide-pad", label: "宽声场合成铺底", description: "缓起音与宽合唱的持续和声", instrument: "pad",
    defaults: { tone: .76, chorus: .54, delay: .17, dynamics: .20 } },
  { id: "dusk-pad", label: "暮色铺底", description: "暗色、慢起慢落的背景层", instrument: "pad",
    defaults: { tone: .54, warmth: .27, chorus: .36, delay: .12 } },
  { id: "glass-synth", label: "玻璃调合成器", description: "带短回声的轻柔泛音点缀", instrument: "soft",
    defaults: { tone: .87, chorus: .12, delay: .36, dynamics: .15 } },
  { id: "round-bass", label: "圆润电贝斯", description: "扎实基音、木质的拨弦起音与克制的中频", instrument: "bass",
    defaults: { tone: .67, warmth: .08, dynamics: .22 }, trimDb: .6 },
  { id: "upright-bass", label: "原声立式贝斯", description: "真实拨弦录音，保留木质音头和自然衰减", instrument: "bass",
    defaults: { tone: .61, warmth: .14, dynamics: .18 }, trimDb: 1.0 },
  { id: "pulse-bass", label: "脉冲后朋贝斯", description: "明晰起音，带少量过载的推进低音", instrument: "bass",
    defaults: { tone: .74, warmth: .09, drive: .24, dynamics: .36 } },
  { id: "analog-lead", label: "模拟主音", description: "有层次的脉冲波与节制的反馈延迟", instrument: "lead",
    defaults: { tone: .83, warmth: .12, delay: .28, drive: .12, dynamics: .22 } },
  { id: "jazz-brushes", label: "爵士刷鼓套件", description: "轻打底鼓与踩镲采样，配以军鼓扫刷", instrument: "drums",
    defaults: { tone: .79, warmth: .06, dynamics: .12 }, trimDb: .7 },
  { id: "post-punk-drums", label: "摇滚鼓组", description: "双力度鼓皮采样，紧实底鼓和清晰重拍", instrument: "drums",
    defaults: { tone: .93, drive: .06, dynamics: .24 }, trimDb: -.7 },
  { id: "lo-fi-drums", label: "Lo-fi 鼓组", description: "暗色鼓组与轻饱和，适合低速律动", instrument: "drums",
    defaults: { tone: .56, warmth: .20, drive: .23, dynamics: .31 } },
];

const presetsById = new Map(instrumentPresets.map(preset => [preset.id, preset]));

export function presetById(id?: string): InstrumentPreset | undefined {
  return id === undefined ? undefined : presetsById.get(id);
}

export function effectiveEffects(track: { instrument: Instrument; preset?: string; effects?: TrackEffects }): Effects {
  const preset = presetById(track.preset);
  const result = { ...defaults, ...(preset?.instrument === track.instrument ? preset.defaults : {}) };
  const controls = Object.keys(defaults) as Array<keyof Effects>;
  for (const control of controls) {
    const value = track.effects?.[control];
    if (typeof value === "number" && Number.isFinite(value)) result[control] = Math.min(1, Math.max(0, value));
  }
  return result;
}
