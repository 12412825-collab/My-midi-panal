import { useEffect, useRef, useState } from 'react';
import type { CSSProperties, FormEvent, ReactNode } from 'react';
import { BAR, MAX_BPM, MAX_TICK, MIN_BPM, PPQ, projectEnd } from '../project/model';
import type { Instrument, Note, Project, Track } from '../project/model';
import { effectiveEffects, instrumentPresets, presetById, type TrackEffects } from '../project/instrument-presets';
import type { LearnTarget } from '../App';
import { PianoRoll, measureMarkers, noteName, pressKey } from './PianoRoll';
import { DirectorPanel } from './DirectorPanel';
import { DeviceDiagnostics, type HardwareInfo } from './DeviceDiagnostics';
import { drumTrack } from '../midi/routing';
import './studio.css';
import './studio-v2.css';
import './studio-v21.css';

export interface StudioViewProps {
  revisionReview?: ReactNode;
  mixReview?: ReactNode;
  project: Project;
  projects: Project[];
  trackId: string;
  position: number;
  mode: 'idle' | 'playing' | 'paused' | 'recording';
  countingIn: boolean;
  metronome: boolean;
  countIn: boolean;
  devices: { id: string; name: string }[];
  deviceId: string;
  midiStatus: string;
  midiSignal: string;
  hardware: HardwareInfo;
  currentNotes: number[];
  recordingNotes: Note[];
  message: string;
  exporting: boolean;
  saveState: string;
  legacy: Project[] | null;
  learning: LearnTarget | null;
  bindings: Record<string, LearnTarget>;
  canUndo: boolean;
  canRedo: boolean;
  peak: (trackId?: string) => number;
  actions: {
    connectMidi: () => void;
    selectDevice: (id: string) => void;
    selectPadTrack: (id: string) => void;
    selectTrack: (id: string) => void;
    replaceNotes: (id: string, notes: Note[]) => void;
    changeTrack: (id: string, patch: Partial<Omit<Track, 'id' | 'notes'>>) => void;
    addTrack: () => void;
    setProject: (patch: Partial<Pick<Project, 'name' | 'bpm' | 'masterVolume' | 'loop'>>) => void;
    play: () => void;
    record: () => void;
    pause: () => void;
    stop: () => void;
    seek: (tick: number) => void;
    toggleMetronome: () => void;
    toggleCountIn: () => void;
    audition: (pitch: number, down: boolean) => void;
    undo: () => void;
    redo: () => void;
    newProject: () => void;
    openProject: (id: string) => void;
    demo: (style: 'chill' | 'funk') => void;
    accompany: (style: 'chill' | 'funk' | 'pop') => void;
    applyPreset: (style: 'chill' | 'funk' | 'pop') => void;
    importFile: (file: File) => void;
    exportFile: (format: 'midi' | 'wav' | 'project' | 'stem' | 'ai') => void;
    testSound: () => void;
    applyDirector: (project: Project) => void;
    auditionProject: (project: Project) => void;
    directorDemo: (id: 'dreamy_post_punk_v1' | 'jazz_trio') => void;
    selectPreset: (id: string, preset: string) => void;
    setMacro: (id: string, key: keyof TrackEffects | 'space', value: number) => void;
    learn: (target: LearnTarget | null) => void;
    refreshDisk: () => void;
    scanLegacy: () => void;
    migrateLegacy: (id: string) => void;
    autoMix: (action: 'measure' | 'recommend' | 'compare') => void;
  };
}

const INSTRUMENTS: Record<Instrument, { name: string; detail: string }> = {
  grand: { name: 'Grand Piano', detail: '清晰的原声钢琴，适合流行与独奏' },
  electric: { name: 'Electric Piano', detail: '温润电钢，适合爵士与 Lo-fi' },
  pad: { name: 'Warm Pad', detail: '绵长铺底，适合氛围与和弦' },
  soft: { name: 'Soft Synth', detail: '柔和合成器，适合分解和弦' },
  bass: { name: 'Bass', detail: '低沉紧实，适合节奏与低音线' },
  lead: { name: 'Lead', detail: '明亮突出，适合主旋律' },
  drums: { name: 'Basic Drums', detail: '基础鼓组，C2 底鼓，D2 军鼓' },
};

const STYLES = {
  chill: 'Lo-fi · 松弛',
  funk: 'Funk · 律动',
  pop: 'Pop · 流行',
} as const;

const learnLabels: Record<LearnTarget, string> = {
  tone: 'Tone · 亮度', warmth: 'Warmth · 暖度', space: 'Space · 空间',
  chorus: 'Chorus · 合唱', delay: 'Delay · 延迟', drive: 'Character · 失真',
  dynamics: 'Dynamics · 动态', 'track-volume': '轨道音量', 'master-volume': '主音量',
  'pad-kick': 'Pad · 底鼓', 'pad-snare': 'Pad · 军鼓', 'pad-hat': 'Pad · 踩镲',
};

function EffectRack({ track, actions, exporting }: Pick<StudioViewProps, 'actions' | 'exporting'> & { track: Track }) {
  const effects = effectiveEffects(track);
  const macros = [
    ['tone', 'Tone · 亮度', effects.tone],
    ['space', 'Space · 空间', Math.min(1, Math.max(track.reverb / .68, effects.delay / .52))],
    ['drive', 'Character · 质感', effects.drive],
    ['dynamics', 'Dynamics · 动态', effects.dynamics],
  ] as const;
  return <section className="panel effect-rack" aria-label="音色效果">
    <div className="panel-line"><h2>{track.name} · 音色效果</h2>
      <button className="button small" aria-pressed={Boolean(track.locked)}
        onClick={() => actions.changeTrack(track.id, { locked: !track.locked })}>{track.locked ? '解锁轨道' : '锁定轨道'}</button>
    </div>
    <div className="effect-controls">
      {macros.map(([key, label, value]) => <label key={key}>{label}<output>{Math.round(value * 100)}%</output>
        <input type="range" min={0} max={100} value={Math.round(value * 100)} disabled={track.locked}
          aria-label={label} onChange={event => actions.setMacro(track.id, key, Number(event.target.value) / 100)} />
      </label>)}
    </div>
    <details className="advanced-effects"><summary>高级效果</summary>
      <div className="effect-controls">
        {(['warmth', 'delay', 'chorus'] as const).map(key => <label key={key}>{learnLabels[key]}
          <input type="range" min={0} max={100} value={Math.round(effects[key] * 100)} disabled={track.locked}
            aria-label={learnLabels[key]} onChange={event => actions.setMacro(track.id, key, Number(event.target.value) / 100)} />
        </label>)}
      </div>
    </details>
    <div className="mix-command-row">
      <button className="button" disabled={exporting} onClick={() => actions.autoMix('measure')}>测量电平</button>
      <button className="button" disabled={exporting} onClick={() => actions.autoMix('recommend')}>建议混音</button>
      <button className="button" disabled={exporting} onClick={() => actions.autoMix('compare')}>A/B 混音</button>
      <button className="button" disabled={exporting} onClick={() => actions.exportFile('stem')}>导出分轨</button>
      <button className="button director-primary" disabled={exporting} onClick={() => actions.exportFile('ai')}>导出 AI 创作包</button>
    </div>
  </section>;
}

function trackColor(track: Track) {
  return { '--track': track.color } as CSSProperties;
}

function positionLabel(tick: number) {
  const absolute = Math.floor(Math.max(0, tick));
  return [Math.floor(absolute / BAR) + 1, Math.floor(absolute / PPQ) % 4 + 1, absolute % PPQ]
    .map((part, index) => String(part).padStart(index === 2 ? 3 : 2, '0')).join('.');
}

function Icon({ type }: { type: 'record' | 'play' | 'pause' | 'stop' | 'chevron' | 'download' | 'upload' | 'keyboard' | 'metronome' | 'loop' }) {
  return <span className={'glyph glyph-' + type} aria-hidden="true" />;
}

function Menu({ className = '', label, name, children }: {
  className?: string;
  label: ReactNode;
  name: string;
  children: (close: () => void) => ReactNode;
}) {
  const details = useRef<HTMLDetailsElement>(null);
  const close = () => { if (details.current) details.current.open = false; };
  useEffect(() => {
    function outside(event: MouseEvent) {
      if (details.current && !details.current.contains(event.target as Node)) close();
    }
    function escape(event: globalThis.KeyboardEvent) {
      if (event.key === 'Escape') close();
    }
    document.addEventListener('click', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('click', outside);
      document.removeEventListener('keydown', escape);
    };
  }, []);
  return <details className={'menu ' + className} ref={details}>
    <summary className="button" aria-label={name}>{label}</summary>
    <div className="menu-surface">{children(close)}</div>
  </details>;
}

function Rename({ project, commit }: { project: Project; commit: (name: string) => void }) {
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const input = event.currentTarget.elements.namedItem('name') as HTMLInputElement;
    const trimmed = input.value.trim();
    if (trimmed && trimmed !== project.name) commit(trimmed);
    else input.value = project.name;
  };
  return <form className="rename" onSubmit={submit}>
    <label htmlFor="project-name">工程名称</label>
    <div><input key={project.name} id="project-name" name="name" defaultValue={project.name} maxLength={90} required />
      <button className="button small" type="submit">重命名</button></div>
  </form>;
}

function PeakMeter({ peak, trackId }: { peak: StudioViewProps['peak']; trackId?: string }) {
  const fill = useRef<HTMLSpanElement>(null);
  const readPeak = useRef(peak);
  readPeak.current = peak;
  useEffect(() => {
    let frame = 0;
    let last = 0;
    let level = 0;
    function paint(time: number) {
      if (time - last > 30 && fill.current) {
        level = Math.max(level * .83, Math.min(1, readPeak.current(trackId)));
        fill.current.style.transform = 'scaleX(' + (level < .004 ? 0 : level.toFixed(3)) + ')';
        last = time;
      }
      frame = requestAnimationFrame(paint);
    }
    frame = requestAnimationFrame(paint);
    return () => cancelAnimationFrame(frame);
  }, [trackId]);
  return <div className="peak-meter" aria-hidden="true"><span ref={fill} /></div>;
}

function LoopControls({ project, change }: { project: Project; change: (loop: Project['loop']) => void }) {
  const lastBar = Math.floor(MAX_TICK / BAR) + 1;
  function update(value: string, side: 'start' | 'end') {
    const bar = Number(value);
    if (!Number.isInteger(bar) || bar < 1 || bar > (side === 'start' ? lastBar - 1 : lastBar)) return;
    const tick = (bar - 1) * BAR;
    if (side === 'start') change({ ...project.loop, start: tick, end: Math.max(tick + BAR, project.loop.end) });
    else change({ ...project.loop, end: Math.max(project.loop.start + BAR, tick) });
  }
  return <div className="loop-range">
    <label htmlFor="loop-start">循环范围</label>
    <input type="number" min={1} max={lastBar - 1} id="loop-start" aria-label="循环起始小节"
      key={'start-' + project.loop.start} defaultValue={Math.floor(project.loop.start / BAR) + 1}
      onBlur={event => update(event.target.value, 'start')} onKeyDown={event => event.key === 'Enter' && event.currentTarget.blur()} />
    <span>–</span>
    <input type="number" min={2} max={lastBar} aria-label="循环结束小节"
      key={'end-' + project.loop.end} defaultValue={Math.floor(project.loop.end / BAR) + 1}
      onBlur={event => update(event.target.value, 'end')} onKeyDown={event => event.key === 'Enter' && event.currentTarget.blur()} />
  </div>;
}

function TrackOverview({ track, duration }: { track: Track; duration: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const target = canvas.current;
    const context = target?.getContext('2d');
    if (!target || !context) return;
    const width = target.width, height = target.height;
    const bars = duration / BAR;
    const x = (tick: number) => Math.floor(tick / duration * width);
    const occupied = new Uint8Array(Math.min(bars, 512));
    context.clearRect(0, 0, width, height);
    for (const note of track.notes) {
      const firstBar = Math.floor(note.start / BAR);
      const lastBar = Math.max(firstBar, Math.floor((note.start + note.duration - 1) / BAR));
      const firstBin = Math.floor(firstBar * occupied.length / bars);
      const lastBin = Math.min(occupied.length - 1, Math.floor(lastBar * occupied.length / bars));
      occupied.fill(1, firstBin, lastBin + 1);
    }
    context.fillStyle = track.color;
    context.globalAlpha = .25;
    occupied.forEach((filled, index) => {
      if (filled) context.fillRect(index / occupied.length * width, 2, width / occupied.length - .5, height - 4);
    });
    context.globalAlpha = .72;
    for (const note of track.notes) {
      context.fillRect(x(note.start), 3 + (127 - note.pitch) / 127 * 8, Math.max(1, x(note.duration)), 2);
    }
  }, [duration, track.color, track.notes]);
  return <canvas ref={canvas} className="arrange-overview" width={1400} height={17} aria-hidden="true" />;
}

function Arrangement({ project, trackId, position, bars, actions }: Pick<StudioViewProps, 'project' | 'trackId' | 'position' | 'actions'> & { bars: number }) {
  const total = bars * BAR;
  const percent = (tick: number) => Math.max(0, Math.min(total, tick)) * 100 / total + '%';
  const measureWidth = 100 / bars + '%';
  return <section className="panel arrangement" aria-label="编排">
    <div className="panel-line">
      <div className="panel-title"><h2>编排</h2><span className="subtle">{project.tracks.length} 轨</span></div>
      <LoopControls project={project} change={loop => actions.setProject({ loop })} />
    </div>
    <div className="arrange-scroll">
      <div className="arrange-sheet" style={{ minWidth: Math.max(480, Math.min(8000, 47 * bars)) }}>
        <div className="arrange-ruler" aria-label="小节">
          {measureMarkers(bars).map(({ bar, span }) => <button key={bar} type="button" aria-label={'编排定位到第 ' + (bar + 1) + ' 小节'}
            onClick={() => actions.seek(bar * BAR)} style={{ width: percent(span * BAR) }}>{bar + 1}</button>)}
        </div>
        {project.tracks.map(track => (
          <button className={'arrange-lane' + (track.id === trackId ? ' selected' : '')}
            style={{ ...trackColor(track), '--measure': measureWidth } as CSSProperties} key={track.id}
            aria-label={'编排选择 ' + track.name} aria-pressed={track.id === trackId} onClick={() => actions.selectTrack(track.id)}>
            <TrackOverview track={track} duration={total} />
          </button>
        ))}
        {project.loop.enabled && <span className="loop-marker" style={{ left: percent(project.loop.start), width: percent(project.loop.end - project.loop.start) }} />}
        <span className="arrange-head" style={{ left: percent(position) }} aria-hidden="true" />
      </div>
    </div>
  </section>;
}

function Mixer({ project, trackId, peak, actions }: Pick<StudioViewProps, 'project' | 'trackId' | 'peak' | 'actions'>) {
  return <section className="panel mixer" aria-label="混音台">
    <div className="panel-line"><div className="panel-title"><h2>混音台</h2></div><span className="subtle">声像 · 空间 · 电平</span></div>
    <div className="mixer-content">
      <div className="mixer-tracks">
        {project.tracks.map(track => <div className={'channel' + (track.id === trackId ? ' selected' : '')} key={track.id} style={trackColor(track)}>
          <div className="channel-top">
            <button className="channel-title" onClick={() => actions.selectTrack(track.id)} aria-label={'混音选择 ' + track.name}><i className="track-dot" />{track.name}</button>
            <div className="channel-toggle">
              <button className="button small" aria-label={'静音 ' + track.name} aria-pressed={track.muted} title="静音" onClick={() => actions.changeTrack(track.id, { muted: !track.muted })}>M</button>
              <button className="button small" aria-label={'独奏 ' + track.name} aria-pressed={track.solo} title="独奏" onClick={() => actions.changeTrack(track.id, { solo: !track.solo })}>S</button>
            </div>
          </div>
          <PeakMeter peak={peak} trackId={track.id} />
          <div className="channel-controls">
            <label className="full">音量 <input type="range" min={0} max={100} value={Math.round(track.volume * 100)}
              aria-label={'音量 ' + track.name} onChange={event => actions.changeTrack(track.id, { volume: Number(event.target.value) / 100 })} /></label>
            <label>声像 <input type="range" min={-100} max={100} value={Math.round(track.pan * 100)}
              aria-label={'声像 ' + track.name} onChange={event => actions.changeTrack(track.id, { pan: Number(event.target.value) / 100 })} /></label>
            <label>混响 <input type="range" min={0} max={100} value={Math.round(track.reverb * 100)}
              aria-label={'混响 ' + track.name} onChange={event => actions.changeTrack(track.id, { reverb: Number(event.target.value) / 100 })} /></label>
          </div>
        </div>)}
      </div>
      <div className="channel master">
        <div className="channel-top"><span className="channel-title">主输出</span><output>{Math.round(project.masterVolume * 100)}%</output></div>
        <PeakMeter peak={peak} />
        <label className="master-volume">总音量 <input type="range" min={0} max={100} aria-label="主音量"
          value={Math.round(project.masterVolume * 100)} onChange={event => actions.setProject({ masterVolume: Number(event.target.value) / 100 })} /></label>
      </div>
    </div>
  </section>;
}

function ScreenKeyboard({ currentNotes, audition, instrument, close }: {
  currentNotes: number[]; audition: StudioViewProps['actions']['audition']; instrument: Instrument; close: () => void;
}) {
  const accidental = new Set([1, 3, 6, 8, 10]);
  const [octave, setOctave] = useState(instrument === 'drums' ? 2 : 4);
  const first = (octave + 1) * 12;
  const keyboard = Array.from({ length: 24 }, (_, index) => first + index);
  let white = 0;
  return <section className="screen-keyboard panel" aria-label="屏幕琴键">
    <div className="panel-line"><div className="panel-title"><Icon type="keyboard" /><h2>屏幕琴键</h2></div><div className="screen-options">
      <button className="button small icon" aria-label="屏幕琴键降低八度" disabled={octave <= 0} onClick={() => setOctave(value => value - 1)}>−</button>
      <span>{noteName(first)}–{noteName(first + 23)}</span>
      <button className="button small icon" aria-label="屏幕琴键升高八度" disabled={octave >= 7} onClick={() => setOctave(value => value + 1)}>+</button>
      <button className="button small icon" aria-label="关闭屏幕琴键" onClick={close}>×</button>
    </div></div>
    <div className="screen-pitches">{keyboard.map(pitch => {
      const chroma = pitch % 12;
      const black = accidental.has(chroma);
      const index = white;
      if (!black) white++;
      return <button key={pitch} type="button" className={(black ? 'black' : 'white') + (currentNotes.includes(pitch) ? ' sounding' : '')}
        data-testid={'screen-key-' + pitch} aria-label={'弹奏 ' + noteName(pitch)}
        style={{ left: (index - (black ? .31 : 0)) * 100 / 14 + '%', width: (black ? .6 : .98) * 100 / 14 + '%' }}
        {...pressKey(pitch, audition)}>{chroma === 0 ? noteName(pitch) : ''}</button>;
    })}</div>
  </section>;
}

function guideSeen() {
  try { return localStorage.getItem('midi-sketch-studio.guide') === 'seen'; } catch { return false; }
}

export function StudioView(props: StudioViewProps) {
  const { project, projects, trackId, position, mode, countingIn, metronome, countIn, devices, deviceId, midiStatus,
    midiSignal, hardware, currentNotes, recordingNotes, message, exporting, saveState, legacy, learning, bindings,
    canUndo, canRedo, actions } = props;
  const [guide, setGuide] = useState(() => !guideSeen());
  const [showKeys, setShowKeys] = useState(false);
  const [style, setStyle] = useState<keyof typeof STYLES>('chill');
  const [view, setView] = useState<'play' | 'compose' | 'mix'>('compose');
  const [director, setDirector] = useState(false);
  const [learnTarget, setLearnTarget] = useState<LearnTarget>('tone');
  const [diagnostics, setDiagnostics] = useState(false);
  const padTrack = drumTrack(project, hardware.padTrack);
  const padStatus = padTrack
    ? padTrack.name + (padTrack.locked ? ' · 已锁定，仅监听' : ' · 试听及录制')
    : hardware.padTrack === 'off' ? '已关闭 Pad 路由' : '暂无可用鼓轨';
  const [favorites, setFavorites] = useState<string[]>(() => {
    try { return JSON.parse(localStorage.getItem('midi-studio.favorite-presets') || '[]'); } catch { return []; }
  });
  const fileInput = useRef<HTMLInputElement>(null);
  const track = project.tracks.find(item => item.id === trackId) || project.tracks[0];
  const bars = Math.max(8, Math.ceil(Math.max(projectEnd(project), project.loop.enabled ? project.loop.end : 0, position) / BAR));
  const busy = mode === 'playing' || mode === 'recording';
  const connected = midiStatus.startsWith('已连接 ');
  const seenDevices = new Map<string, number>();

  function hideGuide() {
    setGuide(false);
    try { localStorage.setItem('midi-sketch-studio.guide', 'seen'); } catch { /* The guide can reopen if storage is unavailable. */ }
  }

  function favorite() {
    if (!track.preset) return;
    const next = favorites.includes(track.preset) ? favorites.filter(id => id !== track.preset) : [...favorites, track.preset];
    setFavorites(next);
    try { localStorage.setItem('midi-studio.favorite-presets', JSON.stringify(next)); } catch { /* Keep changes for this session. */ }
  }

  return <div className="studio-shell">
    <header className="studio-header">
      <div className="studio-brand"><span className="studio-mark" aria-hidden="true"><i /><i /><i /><i /></span><h1>MIDI Sketch Studio</h1></div>
      <div className="header-project">
        <Menu label={<><span>{project.name}</span><Icon type="chevron" /></>} name="项目菜单" className="project-menu">
          {close => <>
            <Rename project={project} commit={name => { actions.setProject({ name }); close(); }} />
            <div className="menu-divider" />
            <button type="button" onClick={() => { actions.newProject(); close(); }}>新建工程</button>
            <h3>打开本地工程</h3>
            <div className="saved-projects">{projects.map(item => <button type="button" key={item.id} aria-current={project.id === item.id ? 'true' : undefined}
              onClick={() => { actions.openProject(item.id); close(); }}>{item.name}</button>)}</div>
            <div className="menu-divider" />
            <button onClick={() => { actions.demo('chill'); close(); }}>打开 Lo-fi 示例</button>
            <button onClick={() => { actions.demo('funk'); close(); }}>打开 Funk 示例</button>
            <div className="menu-divider" />
            <button onClick={() => { actions.refreshDisk(); close(); }}>从磁盘刷新</button>
            <button onClick={actions.scanLegacy}>查找 V1 浏览器工程</button>
            {legacy && (legacy.length ? legacy.map(item => <button key={item.id} type="button"
              onClick={() => { actions.migrateLegacy(item.id); close(); }}>复制 {item.name} 到工作盘</button>) : <p className="subtle">未发现此浏览器的 V1 工程</p>)}
          </>}
        </Menu>
      </div>
      <div className="header-actions">
        <button type="button" className="button secondary-button help-button" aria-expanded={guide} onClick={() => setGuide(value => !value)}>帮助</button>
        <input ref={fileInput} type="file" hidden accept=".mid,.midi,.msketch,.json,application/json,audio/midi" aria-label="导入文件选择器"
          onChange={event => {
            const file = event.target.files?.[0];
            if (file) actions.importFile(file);
            event.target.value = '';
          }} />
        <button type="button" className="button secondary-button" onClick={() => fileInput.current?.click()} aria-label="导入文件"><Icon type="upload" />导入</button>
        <Menu className="export-menu" label={<><Icon type="download" />{exporting ? '导出中' : '导出'}<Icon type="chevron" /></>} name="导出菜单">
          {close => <>
            <button disabled={exporting} onClick={() => { actions.exportFile('midi'); close(); }}>导出 MIDI</button>
            <button disabled={exporting} onClick={() => { actions.exportFile('wav'); close(); }}>导出 WAV</button>
            <button disabled={exporting} onClick={() => { actions.exportFile('project'); close(); }}>备份工程</button>
            <button disabled={exporting} onClick={() => { actions.exportFile('stem'); close(); }}>保存分轨 WAV</button>
            <button disabled={exporting} onClick={() => { actions.exportFile('ai'); close(); }}>保存 AI 创作包</button>
          </>}
        </Menu>
      </div>
    </header>
    <nav className="studio-views" aria-label="工作视图">
      {([['play', 'Play · 弹奏'], ['compose', 'Compose · 编曲'], ['mix', 'Mix & Export · 混音导出']] as const).map(([id, label]) =>
        <button key={id} className="view-button" aria-pressed={view === id} onClick={() => {
          setView(id);
          setDirector(false);
        }}>{label}</button>)}
      <button className="button director-launch" aria-expanded={director} onClick={() => { setView('compose'); setDirector(!director); }}>Music Director</button>
      {props.revisionReview}
    </nav>

    <div className="transport" aria-label="传输控制">
      <div className="transport-group transport-buttons">
        {busy ? <button className="button transport-key" aria-label="暂停" title="暂停 · 空格" onClick={actions.pause}><Icon type="pause" /><span>暂停</span></button>
          : <button className="button transport-key" aria-label="播放" title="播放 · 空格" onClick={actions.play}><Icon type="play" /><span>播放</span></button>}
        <button className="button transport-key" aria-label="停止" title="停止 · Escape" onClick={actions.stop}><Icon type="stop" /><span>停止</span></button>
        <button className="button record-key" aria-label={mode === 'recording' ? '结束录制' : '录制'} aria-pressed={mode === 'recording'}
          onClick={mode === 'recording' ? actions.stop : actions.record}><Icon type="record" />{mode === 'recording' ? '结束录制' : '录制'}</button>
      </div>
      <div className={'position-readout' + (mode === 'recording' ? ' red' : '')}>
        <output aria-label="播放位置">{countingIn ? '预备拍' : positionLabel(position)}</output>
        <span>{countingIn ? '跟随节拍' : '小节 · 拍 · Tick'}</span>
      </div>
      <div className="transport-group tempo-group">
        <label>BPM <input key={project.bpm} type="number" aria-label="BPM" defaultValue={project.bpm} min={MIN_BPM} max={MAX_BPM}
          onBlur={event => {
            const bpm = Number(event.target.value);
            if (Number.isFinite(bpm) && bpm >= MIN_BPM && bpm <= MAX_BPM) actions.setProject({ bpm: Math.round(bpm * 100) / 100 });
            else event.target.value = String(project.bpm);
          }} onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur(); }} /></label>
        <span className="signature">4/4</span>
      </div>
      <div className="transport-group transport-toggles">
        <button className="button" aria-pressed={metronome} onClick={actions.toggleMetronome}><Icon type="metronome" />节拍器</button>
        <button className="button" aria-pressed={countIn} onClick={actions.toggleCountIn}>预备拍</button>
        <button className="button" aria-pressed={project.loop.enabled} onClick={() => actions.setProject({ loop: { ...project.loop, enabled: !project.loop.enabled } })}><Icon type="loop" />循环</button>
      </div>
      <div className="transport-group history">
        <button className="button icon" aria-label="撤销" title="撤销 (Ctrl+Z)" disabled={!canUndo} onClick={actions.undo}>↶</button>
        <button className="button icon" aria-label="重做" title="重做 (Ctrl+Shift+Z)" disabled={!canRedo} onClick={actions.redo}>↷</button>
      </div>
    </div>

    <main className={'workspace studio-view-' + view}>
      <aside className="sidebar">
        <section className="panel device-panel" aria-label="控制器">
          <div className="panel-line"><div className="panel-title"><h2>MIDI 输入</h2></div><span className={'device-light' + (connected ? ' active' : '')} aria-hidden="true" /></div>
          <div className="device-content">
            <label className="visually-hidden" htmlFor="midi-device">输入设备</label>
            <select id="midi-device" value={deviceId} onChange={event => actions.selectDevice(event.target.value)} disabled={!devices.length}>
              <option value="">选择 MIDI 输入</option>
              {devices.map(device => {
                const index = (seenDevices.get(device.name) ?? 0) + 1;
                seenDevices.set(device.name, index);
                return <option key={device.id} value={device.id}>{device.name}{index > 1 ? ' · ' + index : ''}</option>;
              })}
            </select>
            <div className="device-status" role="status">{midiStatus}</div>
            <div className="device-signal">{midiSignal || '等待 MIDI 信号'}</div>
            <div className="device-buttons">
              <button className="button input-connect" onClick={actions.connectMidi}>{connected ? '断开 MIDI' : '连接 MIDI'}</button>
              <button className="button" onClick={actions.testSound}>测试声音</button>
            </div>
            <button type="button" className="button hardware-diagnostics-toggle" onClick={() => setDiagnostics(true)}>硬件诊断</button>
            {diagnostics && <DeviceDiagnostics hardware={hardware} peak={props.peak} padStatus={padStatus}
              close={() => setDiagnostics(false)} connect={actions.connectMidi} testSound={actions.testSound} />}
            <button className="button screen-toggle" aria-expanded={showKeys} onClick={() => setShowKeys(value => !value)}><Icon type="keyboard" />屏幕琴键</button>
            <details className="learn-menu">
              <summary>MIDI Learn</summary>
              <select aria-label="MIDI 学习目标" value={learnTarget} onChange={event => setLearnTarget(event.target.value as LearnTarget)}>
                {Object.entries(learnLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
              </select>
              <button className="button" onClick={() => actions.learn(learning ? null : learnTarget)}>{learning ? '取消绑定' : '开始绑定'}</button>
              {learning && <p>请{learning.startsWith('pad-') ? '按一下打击垫' : '转动想绑定的旋钮'}。</p>}
              <ul>{Object.entries(bindings).map(([key, value]) => <li key={key}>{key} · {learnLabels[value]}</li>)}</ul>
              <label className="pad-routing-label" htmlFor="pad-track-select">Pad 鼓轨</label>
              <select id="pad-track-select" data-testid="pad-track-select" value={hardware.padTrack}
                disabled={mode === 'recording'}
                onChange={event => actions.selectPadTrack(event.target.value)}>
                <option value="auto">自动选择第一个鼓轨</option>
                <option value="off">关闭 Pad 路由</option>
                {!padTrack && hardware.padTrack !== 'auto' && hardware.padTrack !== 'off' &&
                  <option value={hardware.padTrack}>原鼓轨不可用</option>}
                {project.tracks.filter(item => item.instrument === 'drums')
                  .map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
              </select>
              <p className="pad-routing-status">{padStatus}</p>
            </details>
          </div>
        </section>

        <section className="panel tracks-panel" aria-label="轨道">
          <div className="panel-line"><div className="panel-title"><h2>轨道</h2></div>
            <button type="button" className="button small icon" aria-label="添加轨道" title="添加轨道" onClick={actions.addTrack}>+</button>
          </div>
          <div className="track-list">
            {project.tracks.map((item, index) => <button key={item.id} type="button"
              className={'track-item' + (item.id === track.id ? ' selected' : '')} data-testid="track-button"
              style={trackColor(item)} aria-pressed={item.id === track.id}
              onClick={() => actions.selectTrack(item.id)}>
              <span className="track-index" aria-hidden="true">{index + 1}</span>
              <span><strong>{item.name}{item.locked ? ' · 锁定' : ''}</strong><small>{presetById(item.preset)?.label ?? INSTRUMENTS[item.instrument].name}</small></span>
              <span className="track-dot" aria-hidden="true" />
            </button>)}
          </div>
        </section>

        <section className="panel sound-panel" style={trackColor(track)} aria-label="轨道音色与伴奏">
          <div className="panel-line"><div className="panel-title"><span className="track-dot" /><h2>轨道音色</h2></div></div>
          <div className="sound-content">
            <div className="studio-preset-row">
              <select aria-label="乐器预设" value={track.preset || ''} disabled={track.locked}
                onChange={event => actions.selectPreset(track.id, event.target.value)}>
                <option value="">选择音色预设</option>
                {[...instrumentPresets].sort((a, b) => Number(favorites.includes(b.id)) - Number(favorites.includes(a.id))).map(item =>
                  <option key={item.id} value={item.id}>{favorites.includes(item.id) ? '★ ' : ''}{item.label}</option>)}
              </select>
              <button className="button icon" aria-label="收藏音色" disabled={!track.preset} aria-pressed={Boolean(track.preset && favorites.includes(track.preset))} onClick={favorite}>☆</button>
            </div>
            <label className="visually-hidden" htmlFor="track-instrument">轨道音色</label>
            <select id="track-instrument" value={track.instrument} disabled={track.locked}
              onChange={event => actions.changeTrack(track.id, { instrument: event.target.value as Instrument, preset: undefined, effects: undefined })}>
              {Object.entries(INSTRUMENTS).map(([id, sound]) => <option key={id} value={id}>{sound.name}</option>)}
            </select>
            <p>{presetById(track.preset)?.description ?? INSTRUMENTS[track.instrument].detail}</p>
            <label className="accompany-label" htmlFor="accompany-style">曲风预设</label>
            <div className="accompany-controls">
              <select id="accompany-style" value={style} onChange={event => setStyle(event.target.value as keyof typeof STYLES)}>
                {Object.entries(STYLES).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
              </select>
              <div className="accompany-actions">
                <button className="button small" title="将当前曲风的音色和混音设置套用于选中轨道" onClick={() => actions.applyPreset(style)}>套用音色</button>
                <button className="button small" title="按当前曲风创建伴奏轨道" onClick={() => actions.accompany(style)}>添加伴奏</button>
              </div>
            </div>
          </div>
        </section>
      </aside>

      <div className="main-editors">
        {view === 'compose' && <Arrangement project={project} trackId={track.id} position={position} bars={bars} actions={actions} />}
        {view === 'compose' && <PianoRoll key={track.id} track={track} position={position} bars={bars}
          currentNotes={currentNotes} recordingNotes={recordingNotes} locked={mode === 'recording' || Boolean(track.locked)}
          setNotes={notes => actions.replaceNotes(track.id, notes)} seek={actions.seek} audition={actions.audition} />
        }
        {view === 'play' && <section className="panel play-room">
          <div><p>正在监听</p><h2>{presetById(track.preset)?.label ?? INSTRUMENTS[track.instrument].name}</h2>
            <span>{track.name} · {midiSignal}</span></div>
          <button className="button director-primary" onClick={actions.testSound}>试听所选音色</button>
        </section>}
        {view !== 'compose' && <EffectRack track={track} actions={actions} exporting={exporting} />}
        <Mixer project={project} trackId={track.id} peak={props.peak} actions={actions} />
        {view !== 'compose' && props.mixReview}
      </div>

      {director && <DirectorPanel key={project.id} project={project} trackId={track.id}
        apply={actions.applyDirector} audition={actions.auditionProject} demo={actions.directorDemo} close={() => setDirector(false)} />}

      {guide && <section className="panel quick-start" aria-label="首次启动引导">
        <div className="panel-line"><div className="panel-title"><h2>三步开始</h2></div>
          <button type="button" className="button small icon" aria-label="关闭新手引导" onClick={hideGuide}>×</button></div>
        <ol>
          <li><span>连接 MIDI</span><small>选择 SMK25 主输入。也可以用屏幕琴键。</small></li>
          <li><span>测试声音</span><small>试听所选音色，用下方混音台调音量。</small></li>
          <li><span>录制草稿</span><small>按录制开始弹奏，停止后在钢琴卷帘编辑。</small></li>
        </ol>
        <div className="guide-footer"><span>空格 播放 / 暂停 · R 录制 · Ctrl+Z 撤销</span><button className="button small" onClick={hideGuide}>开始创作</button></div>
      </section>}
      {(showKeys || view === 'play') && <ScreenKeyboard instrument={track.instrument} currentNotes={currentNotes} audition={actions.audition}
        close={() => { setShowKeys(false); if (view === 'play') setView('compose'); }} />}
    </main>
    <footer className="statusbar"><span role="status" aria-live="polite">{message || '就绪'}</span><span>{saveState}</span></footer>
  </div>;
}
