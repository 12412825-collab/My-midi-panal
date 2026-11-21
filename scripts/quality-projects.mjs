const bar = 1920;

const coldA = {
  drums: { volume: .40, pan: 0, reverb: .07 },
  bass: { preset: 'pulse-bass', volume: .51, pan: 0, reverb: .025 },
  'clean-guitar': { preset: 'chorus-guitar', volume: .30, pan: -.36, reverb: .24, effects: { chorus: .38, delay: .20, drive: .03, tone: .68 } },
  'fuzz-guitar': { preset: 'fuzz-guitar', volume: .17, pan: .39, reverb: .40, effects: { drive: .69, tone: .39, delay: .13 } },
  lead: { volume: .27, pan: .03, reverb: .19 },
  texture: { volume: .085, reverb: .40 },
};
const coldB = {
  drums: { volume: .37, pan: 0, reverb: .11 },
  bass: { preset: 'round-bass', volume: .51, pan: 0, reverb: .02 },
  'clean-guitar': { preset: 'clean-guitar', volume: .28, pan: -.31, reverb: .33, effects: { chorus: .19, delay: .34, drive: .02, tone: .64 } },
  'fuzz-guitar': { preset: 'overdrive-guitar', volume: .23, pan: .37, reverb: .31, effects: { drive: .38, tone: .47, delay: .21 } },
  lead: { volume: .26, pan: .06, reverb: .26 },
  texture: { volume: .095, reverb: .46 },
};
const jazzA = {
  drums: { preset: 'jazz-brushes', volume: .25, pan: .10, reverb: .09 },
  bass: { preset: 'upright-bass', volume: .41, pan: -.06, reverb: .035, effects: { warmth: .20, tone: .43 } },
  harmony: { preset: 'jazz-grand', volume: .45, pan: -.13, reverb: .17, effects: { tone: .51, dynamics: .08 } },
};
const jazzB = {
  drums: { preset: 'jazz-brushes', volume: .26, pan: .14, reverb: .16 },
  bass: { preset: 'upright-bass', volume: .39, pan: -.07, reverb: .07, effects: { warmth: .24, tone: .38 } },
  harmony: { preset: 'studio-grand', volume: .42, pan: -.11, reverb: .27, effects: { tone: .64, dynamics: .04 } },
};

function touch(notes, role, family) {
  return notes.map(note => {
    const section = Math.floor(note.start / bar);
    const beat = note.start % bar;
    if (family === 'cold') {
      if (role === 'clean-guitar' && section >= 8 && section < 14) {
        return { ...note, duration: Math.max(1, Math.round(note.duration * .87)), velocity: Math.max(1, note.velocity - 6) };
      }
      if (role === 'bass' && beat < 120) return { ...note, velocity: Math.min(127, note.velocity + 8) };
      if (role === 'drums' && note.pitch === 38 && section >= 8) {
        return { ...note, velocity: Math.min(127, note.velocity + (section >= 12 ? 6 : 3)) };
      }
    } else {
      if (role === 'harmony' && section < 4 && beat > 420 && note.pitch < 72) {
        return { ...note, velocity: Math.max(1, note.velocity - 5) };
      }
      if (role === 'bass' && beat < 420 && section % 4 === 0) return { ...note, velocity: Math.min(127, note.velocity + 5) };
      if (role === 'drums' && section < 4 && note.pitch !== 36) return { ...note, velocity: Math.max(1, note.velocity - 4) };
    }
    return note;
  });
}

export function demoVariants(original, family) {
  const jazz = family === 'jazz';
  const choices = jazz ? [
    { key: 'a', title: '灯下练习 · 2.1 A 近席', mix: jazzA, master: .84 },
    { key: 'b', title: '灯下练习 · 2.1 B 木厅', mix: jazzB, master: .81 },
  ] : [
    { key: 'a', title: '冷光 · 2.1 A 清影', mix: coldA, master: .79 },
    { key: 'b', title: '冷光 · 2.1 B 雾层', mix: coldB, master: .76 },
  ];
  return choices.map(choice => {
    const id = 'quality-21-' + family + '-' + choice.key;
    const baseline = { ...original, id, name: choice.title };
    const tracks = original.tracks.map(track => {
      const mix = choice.mix[track.role];
      if (!mix || track.locked) return track;
      return { ...track, ...mix, effects: { ...track.effects, ...mix.effects }, notes: touch(track.notes, track.role, family) };
    });
    return { id, baseline, project: { ...baseline, tracks, masterVolume: choice.master } };
  });
}

export const referencePresets = [
  ['studio-grand', 'grand'], ['jazz-grand', 'grand'], ['warm-ep', 'electric'],
  ['clean-guitar', 'lead'], ['chorus-guitar', 'lead'], ['overdrive-guitar', 'lead'], ['fuzz-guitar', 'lead'],
  ['round-bass', 'bass'], ['upright-bass', 'bass'], ['post-punk-drums', 'drums'], ['jazz-brushes', 'drums'],
];

const pitchedReference = [
  [55, 0, 420, 68], [59, 0, 420, 64], [62, 18, 400, 71], [55, 480, 210, 91], [62, 840, 250, 83],
  [48, 1920, 420, 72], [55, 1920, 420, 71], [60, 1938, 400, 75], [55, 2400, 340, 62], [57, 2880, 600, 87],
  [52, 3840, 560, 87], [55, 3840, 540, 79], [59, 3858, 520, 75], [64, 4560, 230, 88], [60, 5040, 300, 60],
  [55, 5760, 580, 79], [59, 5760, 580, 76], [62, 5778, 560, 82], [67, 6720, 720, 96],
];
const drumsReference = [0, 480, 960, 1440, 1920, 2400, 2880, 3360].flatMap((tick, index) => [
  [index % 2 === 0 ? 36 : 38, tick, 125, index < 4 ? 75 : 102],
  [42, tick, 98, 70], [42, tick + 240, 95, 53],
]);
const bassReference = [28, 33, 35, 31, 28, 40, 38, 35].map((pitch, index) => [
  pitch, index * 480, index % 3 === 0 ? 445 : 240, index < 4 ? 68 + index * 4 : 93 + (index - 4) * 5,
]);

export function referenceProjects(template) {
  return referencePresets.map(([preset, instrument]) => {
    const performance = instrument === 'drums' ? drumsReference : instrument === 'bass' ? bassReference : pitchedReference;
    const notes = performance.map(([pitch, start, duration, velocity], index) => ({
      id: 'n-' + index, pitch, start, duration, velocity,
    }));
    const track = { id: 'performance', name: preset, instrument, preset, volume: .67, pan: 0, reverb: .14,
      muted: false, solo: false, locked: false, color: '#8f88dc', notes };
    return { id: 'sound-' + preset, project: { ...template, id: 'sound-' + preset, name: preset, bpm: 112,
      tracks: [track], masterVolume: .77, director: undefined } };
  });
}
