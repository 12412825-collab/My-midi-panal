import type { Project, Track } from './model';

export interface RevisionChange {
  label: string;
  detail: string;
}

const equal = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right);
const percent = (value: number) => Math.round(value * 100) + '%';
const pan = (value: number) => value === 0 ? '居中' : (value < 0 ? '左 ' : '右 ') + Math.round(Math.abs(value) * 100) + '%';
const yes = (value: boolean | undefined) => value ? '开启' : '关闭';

function noteDiff(before: Track, after: Track): string[] {
  const prev = new Map(before.notes.map(note => [note.id, note]));
  const next = new Set<string>();
  let added = 0, changed = 0;
  for (const note of after.notes) {
    next.add(note.id);
    const prior = prev.get(note.id);
    if (!prior) added++;
    else if (!equal(prior, note)) changed++;
  }
  const removed = before.notes.filter(note => !next.has(note.id)).length;
  const lines: string[] = [];
  if (added) lines.push('新增 ' + added + ' 个音符');
  if (changed) lines.push('调整 ' + changed + ' 个音符');
  if (removed) lines.push('移除 ' + removed + ' 个音符');
  return lines;
}

export function diffRevisions(before: Project, after: Project): RevisionChange[] {
  const result: RevisionChange[] = [];
  if (before.name !== after.name) result.push({ label: '项目名', detail: before.name + ' → ' + after.name });
  if (before.bpm !== after.bpm) result.push({ label: '速度', detail: before.bpm + ' → ' + after.bpm + ' BPM' });
  if (before.masterVolume !== after.masterVolume) result.push({ label: '主音量', detail: percent(before.masterVolume) + ' → ' + percent(after.masterVolume) });
  if (!equal(before.loop, after.loop)) result.push({ label: '循环', detail: '范围或开关有变动' });
  if (!equal(before.director, after.director)) result.push({ label: '曲风与编曲', detail: (before.director?.spec.genre || '未指定') + ' → ' + (after.director?.spec.genre || '未指定') });
  const previous = new Map(before.tracks.map(track => [track.id, track]));
  for (const next of after.tracks) {
    const prior = previous.get(next.id);
    previous.delete(next.id);
    if (!prior) {
      result.push({ label: next.name, detail: '新增轨道，' + next.notes.length + ' 个音符' });
      continue;
    }
    const details = noteDiff(prior, next);
    if (prior.name !== next.name) details.push('名称 ' + prior.name + ' → ' + next.name);
    if (prior.instrument !== next.instrument || prior.preset !== next.preset) details.push('音色 ' + (prior.preset || prior.instrument) + ' → ' + (next.preset || next.instrument));
    if (prior.volume !== next.volume) details.push('音量 ' + percent(prior.volume) + ' → ' + percent(next.volume));
    if (prior.pan !== next.pan) details.push('声像 ' + pan(prior.pan) + ' → ' + pan(next.pan));
    if (prior.reverb !== next.reverb) details.push('混响 ' + percent(prior.reverb) + ' → ' + percent(next.reverb));
    if (prior.locked !== next.locked) details.push(next.locked ? '锁定' : '解锁');
    if (prior.muted !== next.muted) details.push('静音 ' + yes(next.muted));
    if (prior.solo !== next.solo) details.push('独奏 ' + yes(next.solo));
    if (!equal(prior.effects, next.effects)) details.push('效果参数有变动');
    if (details.length) result.push({ label: next.name, detail: details.join(' · ') });
  }
  for (const track of previous.values()) result.push({ label: track.name, detail: '移除轨道' });
  return result;
}
