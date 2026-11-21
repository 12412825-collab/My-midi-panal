export { applyStyle, createDirectorDemo, generateAlternatives } from './compose';
export { createStyleComparisonDemo, measureStyleMidi, styleComparisonBpm, styleComparisonRecipeIds } from './comparison';
export { analyzeMelody, chordSequence, diatonicChord } from './harmony';
export { createAiPrompt, parseStyle } from './parse';
export { createStyleSpec, planSections, styleRecipes } from './recipes';
export { validateStyleSpec } from './validation.mjs';
export type { DirectorPart, DirectorRole, DirectorState, GenerationOptions, Section, StyleRecipe, StyleSpec } from './types';
