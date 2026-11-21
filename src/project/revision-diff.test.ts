import { describe, expect, it } from 'vitest';
import { createProject } from './model';
import { diffRevisions } from './revision-diff';

describe('revision review', () => {
  it('ignores storage timestamp and surfaces note, mix and project changes', () => {
    const before = createProject();
    expect(diffRevisions(before, { ...before, updatedAt: before.updatedAt + 50 })).toEqual([]);
    const after = structuredClone(before);
    after.bpm += 2;
    after.tracks[0].volume = .41;
    after.tracks[0].notes.push({ id: 'test-note', pitch: 68, start: 0, duration: 120, velocity: 95 });
    after.tracks.pop();
    const changes = diffRevisions(before, after);
    expect(changes.map(item => item.detail)).toEqual(expect.arrayContaining([
      expect.stringContaining('BPM'), expect.stringContaining('新增 1 个音符'), '移除轨道',
    ]));
    expect(changes[1].detail).toContain('41%');
    expect(before.tracks[0].notes).toHaveLength(0);
  });
});
