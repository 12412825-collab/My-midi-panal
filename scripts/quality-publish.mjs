import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { decodeProject, validateProject } from './project-codec.mjs';
import { studioPaths } from './paths.mjs';
import { demoVariants } from './quality-projects.mjs';
import { createStudioRepository } from './storage.mjs';

const paths = studioPaths();
const label = process.argv[2] ?? 'quality-2.1';
if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,47}$/.test(label)) throw new Error('Invalid comparison folder');
const output = path.join(paths.exports, label);
const { demos } = JSON.parse(await readFile(path.join(output, 'measurements.json'), 'utf8'));
const repository = createStudioRepository(paths);
const variants = [];
for (const [family, filename] of [
  ['cold', 'Dreamy Post-Punk Demo.msketch'], ['jazz', 'Jazz Trio Demo.msketch'],
]) {
  const original = await readFile(path.join(paths.projects, 'demos', filename));
  const digest = createHash('sha256').update(original).digest('hex');
  for (const variant of demoVariants(decodeProject(original.toString('utf8')), family)) {
    const evidence = demos.find(demo => demo.id === variant.id);
    assert.ok(evidence?.tracks.length && evidence.originalSha256 === digest);
    const exported = decodeProject(await readFile(path.join(output, 'demos', variant.id, 'Project.msketch'), 'utf8'));
    assert.deepEqual(exported, validateProject(variant.project));
    variants.push(variant);
  }
}

function equalContent(a, b) {
  try {
    assert.deepEqual(validateProject({ ...a, updatedAt: 0 }), validateProject({ ...b, updatedAt: 0 }));
    return true;
  } catch { return false; }
}

const results = [];
for (const { id, baseline, project } of variants) {
  let head = await repository.get(id);
  if (!head) head = await repository.save(id, 0, baseline, { operation: 'migration' });
  if (head.revision === 1 && equalContent(head.project, baseline)) {
    head = await repository.save(id, 1, project, { operation: 'apply' });
  }
  const renderedVersion = head.revision === 2 && equalContent(head.project, project);
  results.push({ id, revision: head.revision, renderedVersion });
  console.log(id + ' revision ' + head.revision + (renderedVersion ? ' verified' : ' (existing version kept)'));
}
await writeFile(path.join(output, 'published-projects.json'), JSON.stringify(results, null, 2) + '\n');
