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
}

const defaults: Effects = {
  tone: .88, warmth: 0, chorus: 0, delay: 0, drive: 0, dynamics: 0,
};

export const instrumentPresets: readonly InstrumentPreset[] = [
  { id: "studio-grand", label: "录音室三角钢琴", description: "干净、自然的 Yamaha C5 采样钢琴", instrument: "grand",
    defaults: { tone: .94, dynamics: .14 } },
  { id: "jazz-grand", label: "爵士三角钢琴", description: "圆润触键，适合近距离爵士三重奏", instrument: "grand",
    defaults: { tone: .73, warmth: .28, dynamics: .12 } },
  { id: "soft-grand", label: "柔音三角钢琴", description: "柔和琴槌、低亮度的独奏与和声", instrument: "grand",
    defaults: { tone: .60, warmth: .24, dynamics: .12 } },
  { id: "warm-ep", label: "暖色电钢琴", description: "轻微合唱，钟鸣般的泛音", instrument: "electric",
    defaults: { tone: .78, warmth: .28, chorus: .17, dynamics: .17 } },
  { id: "jazz-ep", label: "爵士电钢琴", description: "清晰的音头与温和的箱体饱和", instrument: "electric",
    defaults: { tone: .71, warmth: .32, drive: .07, dynamics: .22 } },
  { id: "chorus-guitar", label: "清音合唱吉他", description: "拨弦模拟与立体声合唱，适合后朋分解和弦", instrument: "lead",
    defaults: { tone: .81, warmth: .12, chorus: .60, delay: .12, drive: .05, dynamics: .33 } },
  { id: "fuzz-guitar", label: "毛边 Fuzz 吉他", description: "长振弦、饱和失真与较紧的中频", instrument: "lead",
    defaults: { tone: .64, warmth: .22, chorus: .10, delay: .10, drive: .79, dynamics: .42 } },
  { id: "muted-guitar", label: "闷音节奏吉他", description: "短促、干燥的切分拨弦", instrument: "lead",
    defaults: { tone: .79, warmth: .13, drive: .19, dynamics: .32 } },
  { id: "wide-pad", label: "宽声场合成铺底", description: "缓起音与宽合唱的持续和声", instrument: "pad",
    defaults: { tone: .76, chorus: .54, delay: .17, dynamics: .20 } },
  { id: "dusk-pad", label: "暮色铺底", description: "暗色、慢起慢落的背景层", instrument: "pad",
    defaults: { tone: .54, warmth: .27, chorus: .36, delay: .12 } },
  { id: "glass-synth", label: "玻璃调合成器", description: "带短回声的轻柔泛音点缀", instrument: "soft",
    defaults: { tone: .87, chorus: .12, delay: .36, dynamics: .15 } },
  { id: "round-bass", label: "圆润低音贝斯", description: "平顺的正弦底色与克制的中频", instrument: "bass",
    defaults: { tone: .64, warmth: .14, dynamics: .27 } },
  { id: "upright-bass", label: "原声立式贝斯", description: "拨弦共鸣与木质箱体的低音", instrument: "bass",
    defaults: { tone: .60, warmth: .28, dynamics: .32 } },
  { id: "pulse-bass", label: "脉冲后朋贝斯", description: "明晰起音，带少量过载的推进低音", instrument: "bass",
    defaults: { tone: .74, warmth: .09, drive: .24, dynamics: .36 } },
  { id: "analog-lead", label: "模拟主音", description: "有层次的脉冲波与节制的反馈延迟", instrument: "lead",
    defaults: { tone: .83, warmth: .12, delay: .28, drive: .12, dynamics: .22 } },
  { id: "jazz-brushes", label: "爵士刷鼓", description: "柔和军鼓扫刷、软底鼓、轻踩镲", instrument: "drums",
    defaults: { tone: .77, warmth: .13, dynamics: .14 } },
  { id: "post-punk-drums", label: "后朋硬质鼓组", description: "紧实底鼓与清晰的重拍军鼓", instrument: "drums",
    defaults: { tone: .91, drive: .14, dynamics: .36 } },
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
