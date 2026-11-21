import { useState } from 'react';
import { analyzeMelody, applyStyle, generateAlternatives, parseStyle, styleRecipes, validateStyleSpec } from '../director';
import type { GenerationOptions, StyleSpec } from '../director/types';
import type { Project } from '../project/model';

type Demo = 'dreamy_post_punk_v1' | 'jazz_trio';
interface Props {
  project: Project;
  trackId: string;
  apply: (project: Project) => void;
  audition: (project: Project) => void;
  demo: (id: Demo) => void;
  close: () => void;
}

const example = '梦幻、忧郁、稍快的后朋克。让贝斯突出，鼓保持稳，清亮的 Chorus 吉他加上一把带失真和混响的吉他。';
const message = (error: unknown) => error instanceof Error ? error.message : String(error);

export function DirectorPanel({ project, trackId, apply, audition, demo, close }: Props) {
  const [prompt, setPrompt] = useState(project.director?.prompt || '');
  const [recipe, setRecipe] = useState('');
  const [spec, setSpec] = useState<StyleSpec | null>(project.director?.spec ?? null);
  const [json, setJson] = useState(project.director ? JSON.stringify(project.director.spec, null, 2) : '');
  const [seed, setSeed] = useState(project.director?.seed ?? 25);
  const [range, setRange] = useState(false);
  const [first, setFirst] = useState(9);
  const [last, setLast] = useState(16);
  const [keepMix, setKeepMix] = useState(true);
  const [lead, setLead] = useState('');
  const [harmony, setHarmony] = useState<ReturnType<typeof analyzeMelody> | null>(null);
  const [changed, setChanged] = useState<{ version: number; projectId: string; choices: Project[] } | null>(null);
  const [current, setCurrent] = useState(0);
  const [error, setError] = useState('');
  const selection = project.tracks.find(track => track.id === (lead || trackId));
  const candidate = changed?.choices[current];
  const changedRows = candidate?.tracks.filter(track => {
    const old = project.tracks.find(item => item.id === track.id);
    return !old || JSON.stringify(old) !== JSON.stringify(track);
  }) ?? [];
  const stale = changed && (project.updatedAt !== changed.version || project.id !== changed.projectId);

  function useSpec(next: StyleSpec) {
    setSpec(next);
    setJson(JSON.stringify(next, null, 2));
    setChanged(null);
    setError('');
  }

  function parse() {
    try { useSpec(parseStyle(prompt, recipe || undefined)); }
    catch (problem) { setError(message(problem)); }
  }

  function melody() {
    if (!selection?.notes.length) {
      setError('先选择有录音或已编辑音符的旋律轨。');
      return;
    }
    try {
      setHarmony(analyzeMelody(selection.notes));
      setError('');
    } catch (problem) { setError(message(problem)); }
  }

  function generate(kind: 'all' | 'bass') {
    try {
      const document = json ? validateStyleSpec(JSON.parse(json)) : parseStyle(prompt, recipe || undefined);
      const options: GenerationOptions = { prompt, seed, preserveMix: keepMix, leadTrackId: lead || undefined };
      if (range) options.range = { startBar: first - 1, endBar: last };
      const choices = kind === 'bass'
        ? generateAlternatives(project, document, { ...options, role: 'bass' })
        : [applyStyle(project, document, options)];
      setSpec(document);
      setJson(JSON.stringify(document, null, 2));
      setCurrent(0);
      setChanged({ version: project.updatedAt, projectId: project.id, choices });
      setError('');
    } catch (problem) { setError(message(problem)); }
  }

  return <aside aria-label="Music Director" className="director-drawer panel">
    <div className="director-heading">
      <div><p>创作</p><h2>Music Director</h2></div>
      <button type="button" className="button icon" onClick={close} aria-label="关闭 Music Director">×</button>
    </div>
    <div className="director-body">
      <div className="director-demos">
        <button className="button" onClick={() => demo('dreamy_post_punk_v1')}>Dreamy Post-Punk Demo</button>
        <button className="button" onClick={() => demo('jazz_trio')}>Jazz Trio Demo</button>
      </div>
      <label className="director-field">描述想听到的音乐
        <textarea value={prompt} rows={3} placeholder={example} onChange={event => { setPrompt(event.target.value); setChanged(null); }} />
      </label>
      <div className="director-row">
        <select aria-label="曲风配方" value={recipe} onChange={event => {
          setRecipe(event.target.value);
          try { useSpec(parseStyle(prompt, event.target.value || undefined)); }
          catch (problem) { setError(message(problem)); }
        }}>
          <option value="">从描述选择曲风</option>
          {styleRecipes.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
        </select>
        <button className="button director-primary" onClick={parse}>解析描述</button>
      </div>
      {spec && <>
        <section className="director-summary" aria-label="曲风预览">
          <h3>{spec.genre} · {spec.bpm} BPM</h3>
          <p>{spec.key} {spec.mode} · {spec.chords.join(' – ')} · {spec.bars} 小节</p>
          <div className="director-parts">
            {spec.parts.map(part => <span key={part.role}>{part.name} {part.weight}%</span>)}
          </div>
          <p>{spec.sections.map(part => part.name).join(' → ')}</p>
          {!!spec.provenance.inferred.length && <p>默认建议 · {spec.provenance.inferred.join('、')}</p>}
          {!!spec.provenance.warnings.length && <p role="status">{spec.provenance.warnings.join('。')}</p>}
        </section>
        <details className="director-spec">
          <summary>编辑 StyleSpec</summary>
          <textarea aria-label="StyleSpec JSON" rows={8} spellCheck={false} value={json}
            onChange={event => { setJson(event.target.value); setChanged(null); }} />
          <button className="button" onClick={() => {
            try { useSpec(validateStyleSpec(JSON.parse(json))); } catch (problem) { setError(message(problem)); }
          }}>校验配置</button>
        </details>
      </>}
      <div className="director-row">
        <label className="director-field">保留旋律
          <select value={lead} onChange={event => { setLead(event.target.value); setChanged(null); }}>
            <option value="">自动保留手录内容</option>
            {project.tracks.map(track => <option key={track.id} value={track.id}>{track.name}</option>)}
          </select>
        </label>
        <button className="button" onClick={melody}>分析旋律</button>
      </div>
      {harmony && <section className="director-summary" aria-label="旋律和声候选">
        <h3>选择一套和弦</h3>
        {harmony.alternatives.map(option => <div className="harmony-choice" key={option.label}>
          <div><strong>{option.label} · {option.chords.join(' – ')}</strong><p>{option.reason}</p></div>
          <button className="button small" onClick={() => {
            try {
              const base = json ? validateStyleSpec(JSON.parse(json)) : parseStyle(prompt, recipe || undefined);
              useSpec(validateStyleSpec({ ...base, chords: option.chords }));
            } catch (problem) { setError(message(problem)); }
          }}>使用这组和弦</button>
        </div>)}
      </section>}
      <div className="director-options">
        <label><input type="checkbox" checked={keepMix} onChange={event => { setKeepMix(event.target.checked); setChanged(null); }}/> 保留混音</label>
        <label><input type="checkbox" checked={range} onChange={event => { setRange(event.target.checked); setChanged(null); }}/> 只生成区间</label>
        <label>种子 <input type="number" aria-label="随机种子" value={seed} min={0} max={4294967295}
          onChange={event => { setSeed(Math.max(0, Math.floor(Number(event.target.value)))); setChanged(null); }} /></label>
      </div>
      {range && <div className="director-row">
        <label>从第 <input type="number" aria-label="起始小节" min={1} max={64} value={first}
          onChange={event => { setFirst(Number(event.target.value)); setChanged(null); }} /> 小节</label>
        <label>到第 <input type="number" aria-label="末尾小节" min={1} max={64} value={last}
          onChange={event => { setLast(Number(event.target.value)); setChanged(null); }} /> 小节</label>
      </div>}
      <div className="director-row director-actions">
        <button className="button director-primary" onClick={() => generate('all')}>预览编曲</button>
        <button className="button" onClick={() => generate('bass')}>三个贝斯方案</button>
      </div>
      {candidate && <section className="director-summary" aria-label="编曲改动">
        <h3>改动预览</h3>
        {changed && changed.choices.length > 1 && <div className="director-demos">
          {changed.choices.map((_, index) => <button key={index} className="button" aria-pressed={index === current}
            onClick={() => setCurrent(index)}>方案 {String.fromCharCode(65 + index)}</button>)}
        </div>}
        <p>{candidate.bpm} BPM · {candidate.tracks.length} 轨 · {changedRows.length} 轨有改动</p>
        <ul>{changedRows.map(track => <li key={track.id}>{track.name} · {track.notes.length} 个音符{track.locked ? ' · 已锁定' : ''}</li>)}</ul>
        {stale && <p>工程有新修改。应用前请重新生成预览。</p>}
        <div className="director-demos">
          <button className="button" onClick={() => audition(candidate)}>试听方案</button>
          <button className="button director-primary" disabled={Boolean(stale)} onClick={() => {
            apply(candidate);
            setChanged(null);
          }}>应用到工程</button>
        </div>
      </section>}
      {error && <p className="director-feedback" role="status">{error}</p>}
    </div>
  </aside>;
}
