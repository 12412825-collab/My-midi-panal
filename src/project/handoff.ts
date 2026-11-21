import { strToU8, zipSync } from 'fflate';
import { renderWav } from '../audio';
import { createAiPrompt } from '../director';
import { exportMidi } from './midi';
import type { Project, Track } from './model';
import { encodeProject, saveStudioExport } from './storage';

export function safeExportName(name: string) {
  return name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').replace(/^[. ]+|[. ]+$/g, '').slice(0, 75) || 'MIDI Sketch';
}

function stemFile(track: Track, index: number) {
  return String(index + 1).padStart(2, '0') + ' - ' + safeExportName(track.name) + '.wav';
}

export async function saveStems(project: Project, progress: (status: string) => void) {
  const active = project.tracks.filter(track => track.notes.length > 0);
  if (!active.length) throw new Error('工程还没有可以渲染的音符。');
  const prefix = safeExportName(project.name);
  const outputs = [];
  for (const [index, track] of active.entries()) {
    progress('渲染分轨 ' + (index + 1) + '/' + active.length + ' · ' + track.name);
    const stem = await renderWav(project, { trackIds: [track.id] });
    outputs.push(await saveStudioExport(prefix + ' - ' + stemFile(track, index), 'stem', stem.bytes));
  }
  return outputs;
}

export async function exportAiPackage(project: Project, progress: (status: string) => void) {
  const active = project.tracks.filter(track => track.notes.length > 0);
  if (!active.length) throw new Error('工程还没有可以导出的音符。');
  const spec = project.director?.spec;
  const generated = new Set(project.director?.generatedTrackIds ?? []);
  const originals = active.filter(track => !generated.has(track.id));
  const name = safeExportName(project.name);
  progress('渲染立体声混音');
  const mix = await renderWav(project);
  const files: Record<string, Uint8Array> = {
    'Music.mid': exportMidi(project),
    'Stereo Mix.wav': mix.bytes,
    'Project.msketch': strToU8(encodeProject(project)),
  };
  if (originals.length) files['Original Tracks.mid'] = exportMidi({ ...project, tracks: originals });
  if (spec) files['StyleSpec.json'] = strToU8(JSON.stringify(spec, null, 2));
  const manifest = {
    version: 1, project: project.name, tempo: project.bpm, meter: '4/4', key: spec?.key ?? null,
    durationSeconds: mix.durationSeconds, mixPeakDbfs: mix.peakDbfs, mixRmsDbfs: mix.rmsDbfs,
    sections: spec?.sections ?? [],
    tracks: active.map(track => ({ name: track.name, preset: track.preset ?? track.instrument, role: track.role ?? null,
      notes: track.notes.length, locked: Boolean(track.locked), generatedAccompaniment: generated.has(track.id) })),
  };
  for (const [index, track] of active.entries()) {
    progress('渲染 AI 包分轨 ' + (index + 1) + '/' + active.length + ' · ' + track.name);
    const stem = await renderWav(project, { trackIds: [track.id] });
    files['Stems/' + stemFile(track, index)] = stem.bytes;
  }
  files['Arrangement.json'] = strToU8(JSON.stringify(manifest, null, 2));
  const prompt = spec ? createAiPrompt(spec) : 'Develop an original instrumental based on the included MIDI and tempo. Preserve the lead melody where practical.';
  files['AI Prompt.txt'] = strToU8(prompt + '\n\nExisting musical material: ' +
    (originals.map(track => track.name).join(', ') || 'See the primary theme in the MIDI') +
    '.\nExisting arranged parts: ' + manifest.tracks.filter(track => track.generatedAccompaniment).map(track => track.name).join(', ') +
    '.\nExplore production, texture and performance. Keep the pulse and core melodic phrasing where practical.\n' +
    'External audio generation can change notes and timing. No material has been uploaded. Bring rendered results back by aligning their first downbeat at the project tempo.\n');
  progress('打包对齐的 WAV、MIDI 和工程');
  return saveStudioExport(name + ' - AI Package.zip', 'ai', zipSync(files, { level: 0 }));
}
