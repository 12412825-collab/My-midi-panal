const pitches = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const chordIntervals = {
  '': [0, 4, 7], m: [0, 3, 7], '7': [0, 4, 7, 10], m7: [0, 3, 7, 10], maj7: [0, 4, 7, 11],
  '9': [0, 4, 7, 10, 14], m9: [0, 3, 7, 10, 14], maj9: [0, 4, 7, 11, 14],
  '6': [0, 4, 7, 9], m6: [0, 3, 7, 9], sus2: [0, 2, 7], sus4: [0, 5, 7],
  add9: [0, 4, 7, 14], dim: [0, 3, 6], dim7: [0, 3, 6, 9], m7b5: [0, 3, 6, 10], aug: [0, 4, 8],
};
const pitchPattern = /^[A-G][#b]?$/;
const slug = /^[a-z0-9][a-z0-9_-]{0,79}$/;
const chordPattern = /^([A-G][#b]?)(maj9|maj7|m7b5|m9|m7|m6|add9|sus2|sus4|dim7|dim|aug|m|9|7|6)?(?:\/([A-G][#b]?))?$/;
const roles = ['drums', 'bass', 'clean-guitar', 'fuzz-guitar', 'harmony', 'lead', 'texture', 'counter'];
const modes = ['major', 'minor', 'dorian', 'mixolydian'];
const grooves = ['straight-rock', 'four-on-floor', 'half-time', 'lofi', 'shuffle', 'brush-swing', 'ambient', 'cinematic', 'funk'];
const bassModes = ['driving', 'sparse', 'syncopated', 'walking'];
const harmonyPatterns = ['arpeggio', 'strum', 'comping', 'sustain', 'syncopated', 'riff'];
const arrangements = ['build', 'trio', 'pulse', 'arc', 'solo', 'veil', 'wall', 'pocket'];
const effects = ['tone', 'warmth', 'chorus', 'delay', 'drive', 'dynamics'];

export function pitchClass(root) {
  if (!pitchPattern.test(root)) throw new Error('无效调名 ' + root);
  const accidental = root[1] === '#' ? 1 : root[1] === 'b' ? -1 : 0;
  return (pitches[root[0]] + accidental + 12) % 12;
}

export function parseChord(symbol) {
  const match = chordPattern.exec(symbol);
  if (!match) throw new Error('不支持的和弦 ' + symbol);
  const root = pitchClass(match[1]);
  return { root, bass: match[3] ? pitchClass(match[3]) : root, intervals: [...chordIntervals[match[2] || '']] };
}

function invalid(path, expectation) {
  throw new Error('StyleSpec.' + path + ' ' + expectation);
}

function object(value, path, keys, optional = false) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid(path, '需要对象');
  if (Object.keys(value).some(key => !keys.includes(key))) invalid(path, '含未知字段');
  if (!optional && keys.some(key => !Object.hasOwn(value, key))) invalid(path, '缺少必要字段');
  return value;
}

function text(value, path, max = 100) {
  if (typeof value !== 'string' || !value.trim() || value.length > max) invalid(path, '需要 1–' + max + ' 字符的文本');
  return value;
}

function choice(value, path, options) {
  if (!options.includes(value)) invalid(path, '取值范围 ' + options.join(', '));
  return value;
}

function number(value, path, min, max, integer = false) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max || (integer && !Number.isInteger(value))) {
    invalid(path, '需要 ' + min + '–' + max + (integer ? ' 的整数' : ' 之间的数值'));
  }
  return value;
}

function list(value, path, min, max, check) {
  if (!Array.isArray(value) || value.length < min || value.length > max) invalid(path, '需要 ' + min + '–' + max + ' 项');
  value.forEach((item, index) => check(item, path + '[' + index + ']'));
  return value;
}

export function validateStyleSpec(value) {
  const spec = object(value, 'root', [
    'version', 'recipeId', 'genre', 'subgenres', 'moods', 'energy', 'bpm', 'tempoRange', 'meter', 'key', 'mode',
    'chords', 'groove', 'swing', 'humanize', 'bassMode', 'harmonyPattern', 'density', 'bars', 'arrangement', 'sections',
    'parts', 'referenceAesthetic', 'constraints', 'provenance',
  ]);
  choice(spec.version, 'version', [1]);
  if (!slug.test(text(spec.recipeId, 'recipeId', 80))) invalid('recipeId', '需要曲风标识符');
  text(spec.genre, 'genre');
  list(spec.subgenres, 'subgenres', 0, 12, text);
  list(spec.moods, 'moods', 0, 12, text);
  number(spec.energy, 'energy', 0, 1);
  number(spec.bpm, 'bpm', 20, 300);
  list(spec.tempoRange, 'tempoRange', 2, 2, (entry, path) => number(entry, path, 20, 300));
  if (spec.tempoRange[0] > spec.bpm || spec.tempoRange[1] < spec.bpm) invalid('tempoRange', '必须包含 BPM');
  choice(spec.meter, 'meter', ['4/4']);
  if (!pitchPattern.test(text(spec.key, 'key', 2))) invalid('key', '需要 C、F# 或 Bb 等调名');
  choice(spec.mode, 'mode', modes);
  list(spec.chords, 'chords', 1, 64, (entry, path) => parseChord(text(entry, path, 24)));
  choice(spec.groove, 'groove', grooves);
  number(spec.swing, 'swing', 0, .45);
  number(spec.humanize, 'humanize', 0, .9);
  choice(spec.bassMode, 'bassMode', bassModes);
  choice(spec.harmonyPattern, 'harmonyPattern', harmonyPatterns);
  number(spec.density, 'density', 0, 1);
  number(spec.bars, 'bars', 4, 64, true);
  choice(spec.arrangement, 'arrangement', arrangements);
  const usedRoles = new Set();
  let weight = 0;
  list(spec.parts, 'parts', 1, 8, (entry, path) => {
    const part = object(entry, path, ['role', 'name', 'preset', 'weight', 'mix']);
    const role = choice(part.role, path + '.role', roles);
    if (usedRoles.has(role)) invalid(path + '.role', '声部重复');
    usedRoles.add(role);
    text(part.name, path + '.name');
    if (!slug.test(text(part.preset, path + '.preset', 80))) invalid(path + '.preset', '需要音色标识符');
    weight += number(part.weight, path + '.weight', 0, 100);
    const mix = object(part.mix, path + '.mix', ['gainDb', 'pan', 'reverb', 'effects']);
    number(mix.gainDb, path + '.mix.gainDb', -60, 0);
    number(mix.pan, path + '.mix.pan', -1, 1);
    number(mix.reverb, path + '.mix.reverb', 0, 1);
    const overrides = object(mix.effects, path + '.mix.effects', effects, true);
    for (const [key, value] of Object.entries(overrides)) number(value, path + '.mix.effects.' + key, 0, 1);
  });
  if (Math.abs(weight - 100) > .05) invalid('parts.weight', '意图权重合计须为 100');
  let endpoint = 0;
  list(spec.sections, 'sections', 1, 16, (entry, path) => {
    const section = object(entry, path, ['name', 'startBar', 'endBar', 'intensity', 'roles']);
    text(section.name, path + '.name', 48);
    number(section.startBar, path + '.startBar', 0, spec.bars - 1, true);
    number(section.endBar, path + '.endBar', section.startBar + 1, spec.bars, true);
    if (section.startBar !== endpoint) invalid(path + '.startBar', '段落必须连续且互不重叠');
    endpoint = section.endBar;
    number(section.intensity, path + '.intensity', 0, 1);
    list(section.roles, path + '.roles', 1, usedRoles.size, (role, path) => choice(role, path, [...usedRoles]));
    if (new Set(section.roles).size !== section.roles.length) invalid(path + '.roles', '段落声部重复');
  });
  if (endpoint !== spec.bars) invalid('sections', '必须覆盖全部小节');
  text(spec.referenceAesthetic, 'referenceAesthetic', 1000);
  const constraints = object(spec.constraints, 'constraints', ['preserveUserMelody', 'lockedTrackIds']);
  choice(constraints.preserveUserMelody, 'constraints.preserveUserMelody', [true, false]);
  list(constraints.lockedTrackIds, 'constraints.lockedTrackIds', 0, 128, (entry, path) => text(entry, path, 160));
  const provenance = object(spec.provenance, 'provenance', ['explicit', 'inferred', 'warnings']);
  for (const [key, entries] of Object.entries(provenance)) {
    list(entries, 'provenance.' + key, 0, 24, (entry, path) => text(entry, path, 500));
  }
  return structuredClone(spec);
}
