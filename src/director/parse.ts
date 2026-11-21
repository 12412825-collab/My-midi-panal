import { chordSequence, diatonicChord, transposeChord } from './harmony';
import { createStyleSpec, planSections, styleRecipes } from './recipes';
import type { ArrangementId, DirectorRole, Mode, StyleSpec } from './types';
import { pitchClass, validateStyleSpec } from './validation.mjs';

const moodTerms: [string, RegExp][] = [
  ['melancholic', /忧郁|憂鬱|阴郁|傷感|伤感|melanchol|somber|moody/i],
  ['dreamy', /朦胧|朦朧|梦幻|夢幻|空灵|dreamy|hazy|ethereal/i],
  ['restless', /焦躁|紧张|緊張|restless|anxious|tense/i],
  ['warm', /温暖|溫暖|warm|cozy/i], ['dark', /黑暗|冷感|暗黑|dark|cold/i],
  ['chill', /松弛|鬆弛|安静|宁静|chill|relaxed|calm/i], ['bright', /明亮|歡快|欢快|bright|upbeat/i],
  ['aggressive', /激烈|猛烈|aggressiv|intense/i], ['nostalgic', /怀旧|懷舊|nostalg/i],
];
const modeWords: Record<string, Mode> = {
  major: 'major', 大调: 'major', 大調: 'major',
  minor: 'minor', 小调: 'minor', 小調: 'minor', dorian: 'dorian', 多利亚: 'dorian', 多利亞: 'dorian',
  mixolydian: 'mixolydian', 混合利底亚: 'mixolydian',
};
const bounded = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const unique = <T,>(values: T[]) => [...new Set(values)];

function recipeMatch(prompt: string) {
  return styleRecipes.flatMap(recipe => {
    const matches = recipe.aliases.flatMap(alias => {
      const index = prompt.indexOf(alias);
      if (index < 0) return [];
      if (/^[a-z]/.test(alias) && (/[a-z]/.test(prompt[index - 1] ?? '') || /[a-z]/.test(prompt[index + alias.length] ?? ''))) return [];
      return [{ recipe, index, length: alias.length }];
    });
    return matches.sort((a, b) => a.index - b.index || b.length - a.length).slice(0, 1);
  }).sort((a, b) => a.index - b.index || b.length - a.length);
}

export function parseStyle(prompt: string, recipeId?: string): StyleSpec {
  if (prompt.length > 4000) throw new Error('曲风描述最长 4000 字符');
  const normalized = prompt.replaceAll('♯', '#').replaceAll('♭', 'b');
  const matches = recipeMatch(normalized.toLowerCase());
  const id = recipeId || matches[0]?.recipe.id || 'dreamy_post_punk_v1';
  const spec = createStyleSpec(id);
  const explicit: string[] = [];
  const inferred: string[] = [];
  const warnings: string[] = [];
  if (recipeId || matches[0]) explicit.push('曲风：' + spec.genre);
  else inferred.push('曲风：' + spec.genre + '（无明确曲风时的建议）');
  spec.subgenres = unique([...spec.subgenres, ...matches.filter(match => match.recipe.id !== id)
    .filter(match => !match.recipe.aliases.some(alias => matches[0]?.recipe.aliases.some(primary => primary.includes(alias))))
    .map(match => match.recipe.spec.genre)]).slice(0, 12);

  const moods = moodTerms.filter(([, terms]) => terms.test(normalized)).map(([label]) => label);
  if (moods.length) {
    spec.moods = unique([...moods, ...spec.moods]);
    explicit.push('情绪：' + moods.join(' / '));
  } else inferred.push('情绪：' + spec.moods.join(' / '));

  const bpmRange = /\b(?:bpm|tempo)\s*[:：]?\s*(\d{2,3})\s*[-–—~至到]\s*(\d{2,3})|(\d{2,3})\s*[-–—~至到]\s*(\d{2,3})\s*(?:bpm|拍\/分钟)/i.exec(normalized);
  const bpm = /\b(?:bpm|tempo)\s*[:：]?\s*(\d{2,3}(?:\.\d{1,2})?)|(\d{2,3}(?:\.\d{1,2})?)\s*(?:bpm|拍\/分钟)|(?:速度|速率|每分钟)\s*[:：]?\s*(\d{2,3}(?:\.\d{1,2})?)(?:\s*拍)?/i.exec(normalized);
  if (bpmRange) {
    const first = Number(bpmRange[1] || bpmRange[3]), last = Number(bpmRange[2] || bpmRange[4]);
    const min = bounded(Math.min(first, last), 20, 300), max = bounded(Math.max(first, last), 20, 300);
    spec.tempoRange = [min, max];
    spec.bpm = bounded(spec.bpm, min, max);
    explicit.push('速度范围：' + first + '–' + last + ' BPM');
    inferred.push('预览速度：' + spec.bpm + ' BPM');
    if (min !== Math.min(first, last) || max !== Math.max(first, last)) warnings.push('所选速度范围已限制为 20–300 BPM。');
  } else if (bpm) {
    const desired = Number(bpm[1] || bpm[2] || bpm[3]);
    spec.bpm = bounded(desired, 20, 300);
    spec.tempoRange = [Math.min(spec.tempoRange[0], spec.bpm), Math.max(spec.tempoRange[1], spec.bpm)];
    explicit.push('速度：' + desired + ' BPM');
    if (spec.bpm !== desired) warnings.push('所选速度已限制为 20–300 BPM。');
  } else {
    const quicker = /稍快|稍微有点快|提速|更快|快节奏|faster|up-tempo|slightly fast|increase the tempo/i.test(normalized);
    const slower = /慢一点|放慢|减速|慢节奏|slower|down-tempo/i.test(normalized);
    if (quicker !== slower) {
      explicit.push('速度方向：' + (quicker ? '偏快' : '偏慢'));
      spec.bpm = bounded(spec.bpm + (quicker ? 5 : -6), ...spec.tempoRange);
      spec.energy = bounded(spec.energy + (quicker ? .07 : -.1), 0, 1);
    }
    inferred.push('确定速度：' + spec.bpm + ' BPM');
  }

  const meter = /(?:^|[^\d])(\d{1,2})\s*\/\s*(\d{1,2})(?=$|[^\d])/.exec(normalized);
  if (meter) {
    explicit.push('拍号：' + meter[1] + '/' + meter[2]);
    if (meter[1] !== '4' || meter[2] !== '4') warnings.push('当前编曲引擎支持 4/4，预览采用 4/4。');
  } else inferred.push('拍号：4/4');

  const key = /(?<![a-z])(?:\b(?:key|in)\s*[:：]?\s*|调性\s*[:：]?\s*)?([a-g])([#b]?)\s*(major|minor|dorian|mixolydian|大调|小调|大調|小調|多利[亚亞]|混合利底亚)(?![a-z])/i.exec(normalized)
    ?? /(?:\bkey\s*[:：]?\s*|调性\s*[:：]?\s*)([a-g])([#b]?)(m)?(?![a-z])/i.exec(normalized);
  const originalKey = spec.key, originalMode = spec.mode;
  if (key) {
    spec.key = key[1].toUpperCase() + key[2];
    spec.mode = key[3]?.toLowerCase() === 'm' ? 'minor' : modeWords[key[3]?.toLowerCase()] || (key[3] ? spec.mode : 'major');
    explicit.push('调性：' + spec.key + ' ' + spec.mode);
  } else inferred.push('调性：' + spec.key + ' ' + spec.mode);
  const namedChords = /(?:和弦进行|和弦|chord progression|chords|progression)\s*[:：]\s*([^。\n.;；]+)/i.exec(normalized);
  const bareChords = /(?:^|[\s：:])((?:[A-G][#b]?(?:maj[79]|m7b5|m[679]?|add9|sus[24]|dim7?|aug|[679])?(?:\/[A-G][#b]?)?\s*[-–—→]\s*){2,}[A-G][#b]?(?:maj[79]|m7b5|m[679]?|add9|sus[24]|dim7?|aug|[679])?(?:\/[A-G][#b]?)?)(?![a-zA-Z])/u.exec(normalized);
  const requestedChords = (namedChords?.[1] || bareChords?.[1])?.trim()
    .split(/(?:\s|[,，])+(?=(?:\d{2,3}\s*bpm|(?:at|with|and|tempo|key)\s|速度|共\d))/i, 1)[0];
  if (requestedChords) {
    try {
      spec.chords = chordSequence(requestedChords, spec.key, spec.mode);
      explicit.push('和弦：' + spec.chords.join(' – '));
    } catch {
      warnings.push('有无法识别的和弦，保留配方和声。可在 StyleSpec 中输入标准和弦符号。');
    }
  }
  if (!explicit.some(value => value.startsWith('和弦：'))) {
    const delta = pitchClass(spec.key) - pitchClass(originalKey);
    spec.chords = spec.mode === originalMode
      ? spec.chords.map(chord => transposeChord(chord, delta, spec.key))
      : (spec.mode === 'major' ? [0, 4, 5, 3] : [0, 5, 2, 6]).map(degree => diatonicChord(spec.key, spec.mode, degree));
    inferred.push('每小节和弦：' + spec.chords.join(' – '));
  }

  const bars = /(\d{1,3})\s*(?:小节|bars?\b)/i.exec(normalized);
  if (bars) {
    spec.bars = bounded(Number(bars[1]), 4, 64);
    explicit.push('时长：' + bars[1] + ' 小节');
    if (spec.bars !== Number(bars[1])) warnings.push('单次编曲范围为 4–64 小节。');
  } else inferred.push('时长：' + spec.bars + ' 小节');
  if (/straight|直拍/i.test(normalized)) { spec.swing = 0; explicit.push('律动：直拍'); }
  else if (/swing|摇摆|搖擺/i.test(normalized)) { spec.swing = .3; explicit.push('律动：摇摆八分音符'); }
  else inferred.push('律动：' + spec.groove);
  if (/稀疏|留白|sparse|minimal/i.test(normalized)) {
    spec.density = Math.min(spec.density, .4);
    spec.bassMode = 'sparse';
    explicit.push('密度：疏朗');
  } else if (/更饱满|更激烈|密集|denser|intense/i.test(normalized)) {
    spec.density = Math.max(spec.density, .78);
    spec.energy = Math.max(spec.energy, .78);
    explicit.push('密度：偏厚');
  } else inferred.push('编曲密度与动态变化来自曲风建议');

  const bassPattern = /walking bass|行走贝斯|syncopated bass|切分贝斯|driving bass|推动型贝斯|稳定八分贝斯/i.exec(normalized)?.[0]?.toLowerCase();
  if (bassPattern) {
    spec.bassMode = /walking|行走/.test(bassPattern) ? 'walking' : /syncopated|切分/.test(bassPattern) ? 'syncopated' : 'driving';
    explicit.push('贝斯节奏：' + spec.bassMode);
  }
  const noDrums = /不要鼓组?|不加鼓|去掉鼓|无鼓|(?:no|without)\s+(?:a\s+)?drums?/i.test(normalized);
  if (noDrums && spec.parts.length > 1 && spec.parts.some(part => part.role === 'drums')) {
    spec.parts = spec.parts.filter(part => part.role !== 'drums');
    const sum = spec.parts.reduce((total, part) => total + part.weight, 0);
    spec.parts.forEach(part => { part.weight = part.weight * 100 / sum; });
    explicit.push('声部：不加鼓');
  }
  const bass = spec.parts.find(part => part.role === 'bass');
  if (bass && /贝斯.{0,10}(突出|明显|更重|提高)|bass.{0,15}(prominent|forward|louder|up)|prominent bass/i.test(normalized)) {
    bass.mix.gainDb = Math.min(-3, bass.mix.gainDb + 2);
    explicit.push('混音：贝斯更靠前（建议 +2 dB）');
  }
  const guitarEffects: [DirectorRole, RegExp, 'chorus' | 'drive', string, number][] = [
    ['clean-guitar', /chorus|合唱效果|清音吉他/i, 'chorus', '清音吉他的 Chorus', .58],
    ['fuzz-guitar', /fuzz|失真|distort|饱和/i, 'drive', '模糊吉他的 Drive', .6],
  ];
  for (const [role, detect, effect, label, amount] of guitarEffects) {
    const part = spec.parts.find(part => part.role === role);
    if (part && detect.test(normalized)) { part.mix.effects[effect] = Math.max(part.mix.effects[effect] ?? 0, amount); explicit.push('声音设计：' + label); }
  }
  if (/大混响|更空灵|空间感|spacious|big reverb|huge reverb/i.test(normalized)) {
    let affected = 0;
    for (const part of spec.parts.filter(part => ['clean-guitar', 'fuzz-guitar', 'texture'].includes(part.role))) {
      part.mix.reverb = Math.min(.68, part.mix.reverb + .11);
      part.mix.effects.delay = Math.min(.5, (part.mix.effects.delay ?? .18) + .07);
      affected++;
    }
    if (affected) explicit.push('空间：吉他或铺底增加混响与短延迟');
  }
  if (/独奏|solo\s+(?:piano|guitar)|单一段落/i.test(normalized) && spec.parts.length === 1) spec.arrangement = 'solo';
  if (/前奏|intro|逐层|层层|build/i.test(normalized) && spec.parts.length > 1) {
    spec.arrangement = 'build' satisfies ArrangementId;
    explicit.push('曲式：预留前奏和逐层进入');
  } else inferred.push('曲式模板：' + spec.arrangement);
  if (/保留.{0,8}旋律|锁定.{0,8}旋律|keep.{0,16}melody|retain.{0,16}lead/i.test(normalized)) explicit.push('约束：保留并锁定用户旋律');
  else inferred.push('约束：默认保护已有旋律及锁定轨道');
  inferred.push('没有明确提出的音色、每轨权重及混音起点采用曲风建议。');
  spec.sections = planSections(spec.arrangement, spec.bars, spec.parts);
  spec.provenance = { explicit, inferred, warnings };
  return validateStyleSpec(spec);
}

export function createAiPrompt(spec: StyleSpec): string {
  const parts = spec.parts.map(part => part.role.replaceAll('-', ' ')).join(', ');
  const structure = spec.sections.map(section => section.name + ' (' + (section.endBar - section.startBar) + ' bars)').join(' → ');
  return [
    'Original instrumental in a ' + spec.genre + ' direction' + (spec.subgenres.length ? ' with ' + spec.subgenres.join(' and ') + ' textures.' : '.'),
    spec.referenceAesthetic,
    'Mood: ' + spec.moods.join(', ') + '. Tempo: ' + spec.bpm + ' BPM. Meter: ' + spec.meter + '. Key: ' + spec.key + ' ' + spec.mode + '.',
    'Chords: ' + spec.chords.join(' – ') + '. Parts: ' + parts + '. Form: ' + structure + '.',
    spec.constraints.preserveUserMelody
      ? 'When a user lead is supplied, retain its melodic contour and phrasing as closely as practical. Develop the arrangement around it.'
      : 'Develop an original melodic theme over the supplied harmony.',
  ].join(' ');
}
