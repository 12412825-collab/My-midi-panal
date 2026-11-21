import type { ArrangementId, DirectorPart, DirectorRole, Section, StyleRecipe, StyleSpec } from './types';
import { validateStyleSpec } from './validation.mjs';

const roleNames: Record<DirectorRole, string> = {
  drums: '鼓组', bass: '贝斯', 'clean-guitar': '清音 Chorus 吉他', 'fuzz-guitar': '朦胧 Fuzz 吉他',
  harmony: '和弦伴奏', lead: '主旋律', texture: '空间铺底', counter: '对旋律',
};
const roleMix: Record<DirectorRole, { gainDb: number; pan: number; reverb: number }> = {
  drums: { gainDb: -8, pan: 0, reverb: .08 },
  bass: { gainDb: -8.5, pan: 0, reverb: .03 },
  'clean-guitar': { gainDb: -11.5, pan: -.28, reverb: .3 },
  'fuzz-guitar': { gainDb: -16.5, pan: .36, reverb: .44 },
  harmony: { gainDb: -11, pan: -.14, reverb: .19 },
  lead: { gainDb: -10, pan: .05, reverb: .24 },
  texture: { gainDb: -20, pan: .27, reverb: .48 },
  counter: { gainDb: -15, pan: .22, reverb: .27 },
};
type PartInput = [DirectorRole, string, number, Partial<DirectorPart['mix']>?, string?];
type RecipeInput = Pick<StyleRecipe, 'id' | 'label' | 'aliases'> &
  Omit<StyleRecipe['spec'], 'meter' | 'bars' | 'parts' | 'subgenres'> &
  { parts: PartInput[]; subgenres?: string[]; bars?: number };

function recipe(input: RecipeInput): StyleRecipe {
  const { id, label, aliases, parts, bars = 16, subgenres = [], ...spec } = input;
  return {
    id, label, aliases,
    spec: {
      ...spec, meter: '4/4', bars, subgenres,
      parts: parts.map(([role, preset, weight, override, name]) => ({
        role, preset, weight, name: name ?? roleNames[role],
        mix: { ...roleMix[role], effects: {}, ...override },
      })),
    },
  };
}

export const styleRecipes: readonly StyleRecipe[] = [
  recipe({
    id: 'dreamy_post_punk_v1', label: 'Post-Punk · 朦胧后朋克', aliases: ['后朋克', 'post-punk', 'post punk', '后龐克'],
    genre: 'Post-Punk', subgenres: ['Dream Pop', 'Shoegaze'], moods: ['melancholic', 'dreamy', 'restless'],
    energy: .7, bpm: 132, tempoRange: [120, 145], key: 'E', mode: 'minor', chords: ['Em', 'C', 'G', 'D'],
    groove: 'straight-rock', swing: 0, humanize: .16, bassMode: 'driving', harmonyPattern: 'arpeggio',
    density: .7, arrangement: 'build', referenceAesthetic: 'Driving melodic bass, steady backbeat, shimmering chorus guitar, hazy fuzz, spacious ambience and a restrained original lead.',
    parts: [
      ['drums', 'post-punk-drums', 25], ['bass', 'round-bass', 25, { gainDb: -7.5 }, '电贝斯'],
      ['clean-guitar', 'chorus-guitar', 20, { effects: { chorus: .62, delay: .26, tone: .62 } }],
      ['fuzz-guitar', 'fuzz-guitar', 12, { effects: { drive: .58, chorus: .28, delay: .17, tone: .35 } }],
      ['lead', 'analog-lead', 14, { gainDb: -13, effects: { delay: .25, warmth: .62 } }],
      ['texture', 'dusk-pad', 4],
    ],
  }),
  recipe({
    id: 'dream_pop', label: 'Dream Pop · 梦幻流行', aliases: ['梦幻流行', 'dream pop', 'dream-pop'],
    genre: 'Dream Pop', moods: ['dreamy', 'wistful'], energy: .46,
    bpm: 107, tempoRange: [84, 126], key: 'A', mode: 'major', chords: ['Aadd9', 'E/G#', 'F#m7', 'Dmaj7'],
    groove: 'half-time', swing: .04, humanize: .21, bassMode: 'sparse', harmonyPattern: 'arpeggio',
    density: .64, arrangement: 'veil', referenceAesthetic: 'Jangling 3+3+2 chorus guitar, long bass, spacious half-time snare and an airy motif with breathing room.',
    parts: [['drums', 'lo-fi-drums', 16], ['bass', 'round-bass', 16], ['clean-guitar', 'chorus-guitar', 27, { reverb: .47 }], ['lead', 'glass-synth', 19], ['texture', 'wide-pad', 22]],
  }),
  recipe({
    id: 'shoegaze', label: 'Shoegaze · 自赏派', aliases: ['自赏派', '盯鞋', 'shoegaze', 'shoegazing'],
    genre: 'Shoegaze', moods: ['hazy', 'yearning'], energy: .72,
    bpm: 121, tempoRange: [93, 148], key: 'D', mode: 'major', chords: ['Dadd9', 'A', 'Bm7', 'Gmaj7'],
    groove: 'straight-rock', swing: 0, humanize: .24, bassMode: 'driving', harmonyPattern: 'strum',
    density: .82, arrangement: 'wall', referenceAesthetic: 'Sparse intro gives way to sustained fuzzy chords, rising drums and driving repeated-root bass before a quieter return.',
    parts: [['drums', 'post-punk-drums', 19], ['bass', 'round-bass', 17], ['clean-guitar', 'chorus-guitar', 15], ['fuzz-guitar', 'fuzz-guitar', 29, { gainDb: -14, reverb: .55 }], ['lead', 'glass-synth', 12], ['texture', 'wide-pad', 8]],
  }),
  recipe({
    id: 'darkwave', label: 'Darkwave · 暗潮', aliases: ['暗潮', 'darkwave', 'dark wave'],
    genre: 'Darkwave', moods: ['cold', 'brooding'], energy: .67,
    bpm: 112, tempoRange: [94, 138], key: 'C#', mode: 'minor', chords: ['C#m', 'A', 'F#m', 'G#7'],
    groove: 'four-on-floor', swing: 0, humanize: .05, bassMode: 'syncopated', harmonyPattern: 'riff',
    density: .65, arrangement: 'pulse', referenceAesthetic: 'Dark repeating synth bass, tight even drums, vocal-like analogue lead and a cold upper texture.',
    parts: [['drums', 'post-punk-drums', 21], ['bass', 'pulse-bass', 30], ['harmony', 'dusk-pad', 17], ['lead', 'analog-lead', 22], ['texture', 'wide-pad', 10]],
  }),
  recipe({
    id: 'indie_rock', label: 'Indie Rock · 独立摇滚', aliases: ['独立摇滚', 'indie rock', 'indie-rock'],
    genre: 'Indie Rock', moods: ['bright', 'earnest'], energy: .68,
    bpm: 124, tempoRange: [96, 152], key: 'G', mode: 'major', chords: ['G', 'D/F#', 'Em7', 'Cadd9'],
    groove: 'straight-rock', swing: .02, humanize: .26, bassMode: 'syncopated', harmonyPattern: 'strum',
    density: .68, arrangement: 'build', referenceAesthetic: 'Guitar-led strums, organic low-end anchors, unhurried melodic hooks and a wider refrain.',
    parts: [['drums', 'post-punk-drums', 20], ['bass', 'round-bass', 20], ['clean-guitar', 'muted-guitar', 27], ['fuzz-guitar', 'fuzz-guitar', 12, { effects: { drive: .3 } }], ['lead', 'soft-grand', 21]],
  }),
  recipe({
    id: 'jazz_trio', label: 'Jazz Trio · 爵士三重奏', aliases: ['爵士三重奏', '爵士三重', 'jazz trio', '爵士', 'jazz'],
    genre: 'Jazz Trio', moods: ['warm', 'intimate'], energy: .52,
    bpm: 116, tempoRange: [78, 160], key: 'F', mode: 'major',
    chords: ['Fmaj7', 'Dm7', 'Gm9', 'C7', 'Am7', 'D7', 'Gm7', 'C7', 'Fmaj7', 'F7', 'Bbmaj7', 'Bbm7', 'Am7', 'Dm7', 'Gm7', 'C7'],
    groove: 'brush-swing', swing: .31, humanize: .24, bassMode: 'walking', harmonyPattern: 'comping',
    density: .68, arrangement: 'trio', referenceAesthetic: 'An acoustic piano comping and playing a modest theme, stepwise walking upright bass, and brushed drums.',
    parts: [['drums', 'jazz-brushes', 21, { gainDb: -13 }, '刷鼓'], ['bass', 'upright-bass', 32, { gainDb: -10 }, '原声低音'], ['harmony', 'jazz-grand', 47, { gainDb: -10.5, pan: -.05 }, '爵士钢琴']],
  }),
  recipe({
    id: 'jazz_piano', label: 'Jazz Piano Solo · 爵士钢琴独奏', aliases: ['爵士钢琴独奏', '爵士独奏', 'jazz piano solo', 'solo jazz piano', 'jazz piano'],
    genre: 'Jazz Piano Solo', moods: ['reflective', 'intimate'], energy: .34,
    bpm: 88, tempoRange: [55, 140], key: 'Bb', mode: 'major', chords: ['Bbmaj7', 'Gm7', 'Cm9', 'F7', 'Dm7', 'G7', 'Cm7', 'F7'],
    groove: 'shuffle', swing: .25, humanize: .35, bassMode: 'walking', harmonyPattern: 'comping',
    density: .53, arrangement: 'solo', referenceAesthetic: 'Sparse jazz piano voicings, lightly swung figures and a small-room performance perspective.',
    parts: [['harmony', 'jazz-grand', 100, { gainDb: -8, pan: 0, reverb: .18 }, '独奏钢琴']],
  }),
  recipe({
    id: 'neo_soul', label: 'Neo Soul · 新灵魂乐', aliases: ['新灵魂乐', '新灵魂', 'neo soul', 'neo-soul'],
    genre: 'Neo Soul', moods: ['warm', 'silky'], energy: .48,
    bpm: 88, tempoRange: [66, 110], key: 'Ab', mode: 'major', chords: ['Abmaj9', 'Fm9', 'Bbm9', 'Eb9'],
    groove: 'funk', swing: .18, humanize: .3, bassMode: 'syncopated', harmonyPattern: 'syncopated',
    density: .63, arrangement: 'pocket', referenceAesthetic: 'Rootless electric-piano extensions, laid-back sixteenths and a syncopated bass line with a muted-guitar answer.',
    parts: [['drums', 'lo-fi-drums', 19], ['bass', 'round-bass', 24], ['harmony', 'warm-ep', 32], ['counter', 'muted-guitar', 15], ['texture', 'dusk-pad', 10]],
  }),
  recipe({
    id: 'lofi_hip_hop', label: 'Lo-fi Hip Hop · 松弛节拍', aliases: ['低保真', 'lo-fi hip hop', 'lofi hip hop', 'lo-fi', 'lofi'],
    genre: 'Lo-fi Hip Hop', moods: ['chill', 'nostalgic'], energy: .32,
    bpm: 78, tempoRange: [60, 96], key: 'D', mode: 'minor', chords: ['Dm7', 'Gm9', 'C7', 'Fmaj7'],
    groove: 'lofi', swing: .21, humanize: .41, bassMode: 'sparse', harmonyPattern: 'syncopated',
    density: .55, arrangement: 'pulse', referenceAesthetic: 'Dusty warm keys, late percussion accents, quiet textured chords and a simple syncopated pocket.',
    parts: [['drums', 'lo-fi-drums', 24, { gainDb: -12 }], ['bass', 'round-bass', 20], ['harmony', 'warm-ep', 27], ['lead', 'soft-grand', 14], ['texture', 'dusk-pad', 15]],
  }),
  recipe({
    id: 'pop_ballad', label: 'Pop Ballad · 流行抒情', aliases: ['流行抒情', '流行情歌', '抒情流行', 'pop ballad', 'ballad'],
    genre: 'Pop Ballad', moods: ['tender', 'hopeful'], energy: .38,
    bpm: 76, tempoRange: [56, 100], key: 'C', mode: 'major', chords: ['Cadd9', 'G/B', 'Am7', 'Fmaj7'],
    groove: 'half-time', swing: .05, humanize: .19, bassMode: 'sparse', harmonyPattern: 'arpeggio',
    density: .51, arrangement: 'arc', referenceAesthetic: 'A warm lyrical piano, sparse backbeats and sustained backing colour growing toward a refrain.',
    parts: [['drums', 'lo-fi-drums', 12], ['bass', 'round-bass', 18], ['harmony', 'studio-grand', 31, { gainDb: -9 }], ['lead', 'soft-grand', 28], ['texture', 'wide-pad', 11]],
  }),
  recipe({
    id: 'funk', label: 'Funk · 放克', aliases: ['放克', 'funk', 'funky'],
    genre: 'Funk', moods: ['playful', 'tight'], energy: .76,
    bpm: 110, tempoRange: [90, 132], key: 'E', mode: 'dorian', chords: ['Em7', 'Em7', 'A9', 'A9'],
    groove: 'funk', swing: .12, humanize: .15, bassMode: 'syncopated', harmonyPattern: 'syncopated',
    density: .79, arrangement: 'pulse', referenceAesthetic: 'Short clean guitar, rhythm-first bass, clipped offbeat chords and a compact drum pocket.',
    parts: [['drums', 'post-punk-drums', 26], ['bass', 'round-bass', 30, { gainDb: -7.5 }], ['clean-guitar', 'muted-guitar', 22, { reverb: .08 }], ['harmony', 'warm-ep', 14], ['counter', 'analog-lead', 8]],
  }),
  recipe({
    id: 'synthwave', label: 'Synthwave · 合成器浪潮', aliases: ['合成器浪潮', '合成浪潮', 'synthwave', 'retrowave'],
    genre: 'Synthwave', moods: ['nostalgic', 'driving'], energy: .71,
    bpm: 106, tempoRange: [82, 136], key: 'A', mode: 'minor', chords: ['Am', 'Fmaj7', 'C', 'G'],
    groove: 'four-on-floor', swing: 0, humanize: .07, bassMode: 'driving', harmonyPattern: 'arpeggio',
    density: .73, arrangement: 'pulse', referenceAesthetic: 'Pulsing octave bass, broad pads, arpeggiated synth harmony and a clear lead above the pulse.',
    parts: [['drums', 'post-punk-drums', 20], ['bass', 'pulse-bass', 25], ['harmony', 'glass-synth', 16], ['lead', 'analog-lead', 23], ['texture', 'wide-pad', 16]],
  }),
  recipe({
    id: 'ambient', label: 'Ambient · 氛围', aliases: ['氛围音乐', '环境音乐', 'ambient'],
    genre: 'Ambient', moods: ['spacious', 'calm'], energy: .18,
    bpm: 60, tempoRange: [36, 90], key: 'D', mode: 'dorian', chords: ['Dm9', 'G6', 'Cmaj7', 'Dm9'],
    groove: 'ambient', swing: 0, humanize: .31, bassMode: 'sparse', harmonyPattern: 'sustain',
    density: .37, arrangement: 'arc', referenceAesthetic: 'Long evolving chords, open spacing and generous air around a spare piano motif.',
    parts: [['bass', 'pulse-bass', 12, { gainDb: -20 }], ['harmony', 'wide-pad', 37], ['lead', 'soft-grand', 21, { reverb: .48 }], ['texture', 'dusk-pad', 30]],
  }),
  recipe({
    id: 'alternative_rock', label: 'Alternative Rock · 另类摇滚', aliases: ['另类摇滚', '替代摇滚', 'alternative rock', 'alt rock', 'alt-rock'],
    genre: 'Alternative Rock', moods: ['gritty', 'urgent'], energy: .84,
    bpm: 138, tempoRange: [106, 172], key: 'A', mode: 'minor', chords: ['Am', 'F', 'Dm', 'G'],
    groove: 'straight-rock', swing: 0, humanize: .23, bassMode: 'driving', harmonyPattern: 'riff',
    density: .83, arrangement: 'build', referenceAesthetic: 'Rhythmic distorted guitar, strong drum fills and a loud-quiet section contrast.',
    parts: [['drums', 'post-punk-drums', 23], ['bass', 'round-bass', 23], ['clean-guitar', 'muted-guitar', 13], ['fuzz-guitar', 'fuzz-guitar', 24, { effects: { drive: .68 } }], ['lead', 'analog-lead', 17]],
  }),
  recipe({
    id: 'cinematic', label: 'Cinematic · 电影感', aliases: ['电影感', '影视配乐', 'cinematic', 'film score'],
    genre: 'Cinematic', moods: ['dramatic', 'expansive'], energy: .58,
    bpm: 92, tempoRange: [56, 125], key: 'D', mode: 'minor', chords: ['Dm', 'Bbmaj7', 'Fadd9', 'C'],
    groove: 'cinematic', swing: 0, humanize: .16, bassMode: 'sparse', harmonyPattern: 'arpeggio',
    density: .61, arrangement: 'arc', referenceAesthetic: 'Wide sustained layers and a measured rising ostinato, with drum accents at structural boundaries.',
    parts: [['drums', 'post-punk-drums', 13, { gainDb: -14, reverb: .32 }], ['bass', 'round-bass', 15], ['harmony', 'studio-grand', 24], ['lead', 'soft-grand', 19], ['texture', 'wide-pad', 29, { gainDb: -15 }]],
  }),
];

const structures: Record<ArrangementId, readonly [string, number, number, (readonly DirectorRole[])?][]> = {
  build: [
    ['Intro', .25, .48, ['drums', 'bass', 'clean-guitar', 'harmony', 'texture']],
    ['Main', .50, .77, ['drums', 'bass', 'clean-guitar', 'harmony', 'lead', 'texture', 'counter']],
    ['Chorus', .75, 1],
    ['Variation', 1, .92],
  ],
  trio: [['Intro', .125, .46, ['harmony', 'bass']], ['Main', .75, .77], ['Variation', 1, .94]],
  pulse: [['Intro', .25, .46, ['drums', 'bass', 'harmony', 'texture']], ['Main', .75, .81], ['Variation', 1, 1]],
  arc: [['Intro', .25, .32, ['harmony', 'lead', 'texture']], ['Main', .75, .83], ['Outro', 1, .42, ['bass', 'harmony', 'lead', 'texture']]],
  solo: [['Theme', .5, .59], ['Variation', 1, .85]],
  veil: [
    ['Veil', .25, .34, ['clean-guitar', 'texture']],
    ['Half-Time', .5, .6],
    ['Bloom', .75, .82],
    ['Drift', 1, .48, ['bass', 'clean-guitar', 'lead', 'texture']],
  ],
  wall: [
    ['Hush', .25, .40, ['drums', 'bass', 'clean-guitar', 'texture']],
    ['Swell', .5, .66],
    ['Wall', .875, 1],
    ['Release', 1, .36, ['clean-guitar', 'texture']],
  ],
  pocket: [
    ['Pocket', .25, .42, ['drums', 'bass', 'harmony']],
    ['Response', .5, .68, ['drums', 'bass', 'harmony', 'counter']],
    ['Lift', .75, .9],
    ['Settle', 1, .64, ['drums', 'bass', 'harmony', 'counter']],
  ],
};

export function planSections(arrangement: ArrangementId, bars: number, parts: readonly DirectorPart[]): Section[] {
  const structure = structures[arrangement];
  const allRoles = parts.map(part => part.role);
  let startBar = 0;
  return structure.map(([name, endFraction, intensity, preferred], index) => {
    const endBar = Math.max(startBar + 1, Math.min(bars - (structure.length - 1 - index), Math.round(bars * endFraction)));
    const eligible = preferred ? allRoles.filter(role => preferred.includes(role)) : allRoles;
    const section = { name, startBar, endBar, intensity, roles: eligible.length ? eligible : allRoles.slice() };
    startBar = endBar;
    return section;
  });
}

export function createStyleSpec(recipeId: string): StyleSpec {
  const recipe = styleRecipes.find(item => item.id === recipeId);
  if (!recipe) throw new Error('找不到曲风 ' + recipeId);
  const data = structuredClone(recipe.spec);
  return validateStyleSpec({
    ...data, version: 1, recipeId,
    sections: planSections(data.arrangement, data.bars, data.parts),
    constraints: { preserveUserMelody: true, lockedTrackIds: [] },
    provenance: {
      explicit: ['曲风配方：' + recipe.label],
      inferred: ['BPM、拍号、和声与律动', '声部分工、曲式、音色与混音起点', '默认保留已录制旋律及锁定轨道'],
      warnings: [],
    },
  });
}
