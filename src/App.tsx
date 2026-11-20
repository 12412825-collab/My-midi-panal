import { useEffect, useRef, useState } from 'react';
import { AudioEngine, PlaybackScheduler, exportWav } from './audio';
import { MidiDeviceManager, type DeviceState } from './device';
import {
  MAX_BPM, MAX_TICK, MIN_BPM, PPQ, addAccompaniment, createDemo, createProject, createTrack, projectEnd,
  type Note, type Project, type Track,
} from './project/model';
import { RecordingEngine, type InputEvent } from './project/recording';
import { exportMidi, importMidi, midiExportWarnings } from './project/midi';
import { soundPresets } from './project/presets';
import { decodeProject, encodeProject, getActiveProject, listProjects, saveProject, setActiveProject } from './project/storage';
import { StudioView } from './ui/StudioView';

type Mode = 'idle' | 'playing' | 'paused' | 'recording';
type Format = 'midi' | 'wav' | 'project';
type Style = 'chill' | 'funk' | 'pop';
type ProjectPatch = Partial<Pick<Project, 'name' | 'bpm' | 'masterVolume' | 'loop'>>;
type TrackPatch = Partial<Omit<Track, 'id' | 'notes'>>;

const computerKeys = ['KeyA', 'KeyW', 'KeyS', 'KeyE', 'KeyD', 'KeyF', 'KeyT', 'KeyG', 'KeyY', 'KeyH', 'KeyU', 'KeyJ', 'KeyK'];
const pitches = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
const pitchName = (pitch: number) => pitches[pitch % 12] + (Math.floor(pitch / 12) - 1);
const bounds = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));
const pendingDevice: DeviceState = { devices: [], deviceId: '', status: '等待连接', state: 'idle' };
const errorText = (error: unknown) => error instanceof Error ? error.message : String(error);

function download(data: BlobPart, type: string, name: string): void {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = name;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 15_000);
}

function createRuntime() {
  const audio = new AudioEngine();
  return { audio, scheduler: new PlaybackScheduler(audio) };
}

export function App() {
  const [runtime] = useState(createRuntime);
  const [project, setProjectValue] = useState<Project>(() => createProject());
  const current = useRef(project);
  const [projects, setProjects] = useState<Project[]>([]);
  const [trackId, setTrack] = useState(project.tracks[0].id);
  const activeTrack = useRef(trackId);
  const [position, setPosition] = useState(0);
  const cursor = useRef(0);
  const [mode, setModeValue] = useState<Mode>('idle');
  const operating = useRef<Mode>('idle');
  const [countingIn, setCountingIn] = useState(false);
  const [metronome, setMetronome] = useState(false);
  const [countIn, setCountIn] = useState(true);
  const [device, setDevice] = useState<DeviceState>(pendingDevice);
  const manager = useRef<MidiDeviceManager | null>(null);
  const [midiSignal, setMidiSignal] = useState('等待 MIDI 信号');
  const [currentNotes, setCurrentNotes] = useState<number[]>([]);
  const held = useRef(new Map<string, number>());
  const auditioning = useRef(new Set<number>());
  const [recordingNotes, setRecordingNotes] = useState<Note[]>([]);
  const take = useRef<{ engine: RecordingEngine; track: string } | null>(null);
  const [message, setMessage] = useState('');
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const writes = useRef<Promise<unknown>>(Promise.resolve());
  const past = useRef<Project[]>([]);
  const future = useRef<Project[]>([]);
  const lastEdit = useRef<{ key: string; time: number } | null>(null);
  const runningId = useRef(0);
  const starting = useRef(false);
  const handlers = useRef({
    input: (_event: InputEvent, _time: number) => {},
    lost: (_reason: 'disconnect' | 'switch') => {},
  });

  function setMode(next: Mode): void {
    operating.current = next;
    setModeValue(next);
  }

  function moveCursor(tick: number): void {
    cursor.current = bounds(Math.round(tick), 0, MAX_TICK);
    setPosition(cursor.current);
  }

  function selectTrack(id: string): void {
    if (activeTrack.current === id || !current.current.tracks.some(track => track.id === id)) return;
    if (operating.current === 'recording') pause();
    releaseLive();
    activeTrack.current = id;
    setTrack(id);
  }

  function queueSave(value: Project, activate = false): void {
    setProjects(list => [value, ...list.filter(item => item.id !== value.id)].sort((a, b) => b.updatedAt - a.updatedAt));
    writes.current = writes.current.catch(() => {}).then(async () => {
      await saveProject(value);
      if (activate) await setActiveProject(value.id);
    }).catch(error => setMessage('自动保存失败。可先备份工程。' + errorText(error)));
  }

  function installProject(value: Project, save = true, activate = false): void {
    current.current = value;
    setProjectValue(value);
    runtime.audio.sync(value);
    if (save) queueSave(value, activate);
  }

  function edit(value: Project, key = ''): void {
    const before = current.current;
    if (value === before) return;
    const time = performance.now();
    if (!key || lastEdit.current?.key !== key || time - lastEdit.current.time > 350) {
      past.current = [...past.current.slice(-49), before];
    }
    lastEdit.current = key ? { key, time } : null;
    future.current = [];
    installProject({ ...value, updatedAt: Date.now() });
  }

  function history(direction: 'undo' | 'redo'): void {
    if (starting.current || operating.current === 'recording') return;
    const from = direction === 'undo' ? past : future;
    const to = direction === 'undo' ? future : past;
    const next = from.current.pop();
    if (!next) return;
    stop();
    to.current.push(current.current);
    lastEdit.current = null;
    installProject({ ...next, updatedAt: Date.now() });
    if (!next.tracks.some(track => track.id === activeTrack.current)) selectTrack(next.tracks[0].id);
  }

  function activate(value: Project, note: string, isNew = false): void {
    stop();
    past.current = [];
    future.current = [];
    lastEdit.current = null;
    installProject(isNew ? { ...value, updatedAt: Date.now() } : value, true, true);
    selectTrack(value.tracks[0].id);
    setMessage(note);
  }

  function releaseLive(): void {
    runtime.audio.panic();
    held.current.clear();
    auditioning.current.clear();
    setCurrentNotes([]);
  }

  function receive(event: InputEvent, source: 'hardware' | 'screen', timeStamp?: number, monitor = true): void {
    const target = take.current?.track || activeTrack.current;
    if (event.kind !== 'sustain') {
      const key = source + ':' + event.channel + ':' + event.pitch;
      if (event.kind === 'on') held.current.set(key, event.pitch);
      else held.current.delete(key);
      setCurrentNotes(Array.from(new Set(held.current.values())));
    }
    if (source === 'hardware') {
      if (event.kind === 'on') setMidiSignal(pitchName(event.pitch) + ' · 力度 ' + event.velocity);
      else if (event.kind === 'sustain') setMidiSignal(event.value >= 64 ? '延音踏板按下' : '延音踏板松开');
    }
    if (take.current && !runtime.scheduler.countingIn) {
      const lagMs = timeStamp === undefined ? 0 : bounds(performance.now() - timeStamp, 0, 150);
      const tick = runtime.scheduler.position - lagMs * PPQ * current.current.bpm / 60_000;
      take.current.engine.input(event, Math.max(cursor.current, Math.round(tick)));
    }
    if (monitor) runtime.audio.input(target, event);
  }

  handlers.current.input = (event, time) => receive(event, 'hardware', time);
  handlers.current.lost = reason => {
    if (operating.current === 'recording') pause();
    releaseLive();
    setMidiSignal('等待 MIDI 信号');
    if (reason === 'disconnect') setMessage('MIDI 已断开。悬挂的声音已释放。');
  };

  useEffect(() => {
    let alive = true;
    const deviceManager = new MidiDeviceManager(setDevice, (event, time) => handlers.current.input(event, time),
      reason => handlers.current.lost(reason));
    manager.current = deviceManager;
    void (async () => {
      try {
        const [saved, entries] = await Promise.all([getActiveProject(), listProjects()]);
        if (!alive) return;
        setProjects(entries);
        const opened = saved || entries[0];
        if (opened) {
          installProject(opened, false);
          activeTrack.current = opened.tracks[0].id;
          setTrack(activeTrack.current);
        } else {
          installProject(current.current, true, true);
        }
      } catch (error) {
        if (alive) setMessage('无法读取本地工程。你仍可编辑并备份。' + errorText(error));
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
      deviceManager.dispose();
      runtime.scheduler.stop();
      runtime.audio.dispose();
    };
  }, [runtime]);

  useEffect(() => {
    if (mode !== 'playing' && mode !== 'recording') return;
    let frame = 0;
    let previous = 0;
    const update = (time: number) => {
      if (time - previous > 31 && !starting.current) {
        previous = time;
        const tick = runtime.scheduler.position;
        setPosition(tick);
        setCountingIn(runtime.scheduler.countingIn);
        if (take.current) setRecordingNotes(take.current.engine.preview(Math.max(0, tick)));
      }
      frame = requestAnimationFrame(update);
    };
    frame = requestAnimationFrame(update);
    return () => cancelAnimationFrame(frame);
  }, [mode, runtime]);

  async function unlock(): Promise<boolean> {
    try {
      await runtime.audio.unlock();
      return true;
    } catch (error) {
      setMessage('声音未能启动。请用 Edge 打开工作台，并点击「测试声音」。' + errorText(error));
      return false;
    }
  }

  function connectMidi(): void {
    if (device.state === 'connected') {
      manager.current?.disconnect();
      return;
    }
    void unlock();
    manager.current?.connect();
  }

  function finishTake(tick: number): void {
    const recording = take.current;
    take.current = null;
    setRecordingNotes([]);
    if (!recording) return;
    const notes = recording.engine.finish(Math.round(tick));
    if (!notes.length) {
      setMessage('这次没有录到音符。');
      return;
    }
    const value = current.current;
    edit({
      ...value,
      tracks: value.tracks.map(track => track.id === recording.track
        ? { ...track, notes: [...track.notes, ...notes].sort((a, b) => a.start - b.start || a.pitch - b.pitch) }
        : track),
    });
    setMessage('本次录制添加了 ' + notes.length + ' 个音符，已加入自动保存队列。');
  }

  function stop(): void {
    runningId.current++;
    starting.current = false;
    finishTake(runtime.scheduler.position);
    runtime.scheduler.stop();
    setMode('idle');
    setCountingIn(false);
    moveCursor(0);
    releaseLive();
  }

  function pause(): void {
    if (operating.current !== 'playing' && operating.current !== 'recording') return;
    runningId.current++;
    const tick = starting.current ? cursor.current : runtime.scheduler.pause();
    starting.current = false;
    finishTake(tick);
    setMode('paused');
    setCountingIn(false);
    moveCursor(tick);
    releaseLive();
  }

  async function begin(record: boolean): Promise<void> {
    if (starting.current) return;
    if (operating.current === 'playing' && !record) return;
    if (operating.current === 'recording') {
      pause();
      if (record) return;
    }
    if (operating.current === 'playing') pause();
    const value = current.current;
    const position = !record && cursor.current >= projectEnd(value) ? 0 : cursor.current;
    const token = ++runningId.current;
    starting.current = true;
    if (!await unlock() || token !== runningId.current) {
      if (token === runningId.current) starting.current = false;
      return;
    }
    moveCursor(position);
    if (record) {
      take.current = { engine: new RecordingEngine(), track: activeTrack.current };
      setRecordingNotes([]);
    }
    setMode(record ? 'recording' : 'playing');
    setCountingIn(record && countIn);
    try {
      await runtime.scheduler.start(current.current, {
        position, metronome, countIn: record && countIn, record,
        onEnd: () => {
          if (token !== runningId.current) return;
          finishTake(runtime.scheduler.position);
          moveCursor(runtime.scheduler.position);
          setMode('idle');
          setCountingIn(false);
        },
      });
      if (token === runningId.current) starting.current = false;
    } catch (error) {
      if (token !== runningId.current) return;
      stop();
      setMessage('播放或录制启动失败。' + errorText(error));
    }
  }

  function seek(tick: number): void {
    if (operating.current === 'playing' || operating.current === 'recording') pause();
    moveCursor(tick);
  }

  function setProject(patch: ProjectPatch): void {
    if ('name' in patch) {
      const name = patch.name?.trim().slice(0, 100);
      if (!name) return;
      patch = { ...patch, name };
    }
    if (patch.bpm !== undefined) patch.bpm = bounds(patch.bpm, MIN_BPM, MAX_BPM);
    if (patch.masterVolume !== undefined) patch.masterVolume = bounds(patch.masterVolume, 0, 1);
    if (patch.loop) {
      const start = bounds(Math.round(patch.loop.start), 0, MAX_TICK - PPQ);
      patch.loop = { enabled: patch.loop.enabled, start, end: bounds(Math.round(patch.loop.end), start + PPQ, MAX_TICK) };
    }
    if (patch.loop || patch.bpm !== undefined) pause();
    const keys = Object.keys(patch);
    if (keys.every(key => Object.is(current.current[key as keyof Project], patch[key as keyof ProjectPatch]))) return;
    edit({ ...current.current, ...patch }, keys.join('+'));
  }

  function changeTrack(id: string, patch: TrackPatch): void {
    if (patch.instrument) {
      if (operating.current === 'recording') pause();
      releaseLive();
    }
    const value = current.current;
    const keys = Object.keys(patch) as Array<keyof TrackPatch>;
    const track = value.tracks.find(item => item.id === id);
    if (!track || keys.every(key => Object.is(track[key], patch[key]))) return;
    edit({ ...value, tracks: value.tracks.map(item => item.id === id ? { ...item, ...patch } : item) },
      id + ':' + keys.join('+'));
  }

  function replaceNotes(id: string, notes: Note[]): void {
    if (operating.current === 'recording') return;
    if (operating.current === 'playing') pause();
    const value = current.current;
    edit({ ...value, tracks: value.tracks.map(track => track.id === id ? { ...track, notes } : track) });
  }

  function addTrack(): void {
    const value = current.current;
    const track = createTrack(value.tracks.length);
    edit({ ...value, tracks: [...value.tracks, track] });
    selectTrack(track.id);
  }

  function audition(pitch: number, down: boolean): void {
    if (down) {
      if (auditioning.current.has(pitch)) return;
      auditioning.current.add(pitch);
      const event: InputEvent = { kind: 'on', channel: 15, pitch, velocity: 98 };
      const target = activeTrack.current;
      if (runtime.audio.running) {
        receive(event, 'screen');
        return;
      }
      const started = performance.now();
      receive(event, 'screen', undefined, false);
      void unlock().then(ok => {
        if (!ok || activeTrack.current !== target) return;
        if (auditioning.current.has(pitch)) runtime.audio.input(target, event);
        else if (performance.now() - started < 450) {
          runtime.audio.input(target, { ...event, channel: 13 });
          window.setTimeout(() => runtime.audio.input(target, { kind: 'off', pitch, channel: 13 }), 110);
        }
      });
    } else {
      if (!auditioning.current.delete(pitch)) return;
      receive({ kind: 'off', channel: 15, pitch }, 'screen');
    }
  }

  function testSound(): void {
    const target = current.current.tracks.find(track => track.id === activeTrack.current);
    const pitch = target?.instrument === 'drums' ? 36 : target?.instrument === 'bass' ? 43 : 60;
    void unlock().then(ok => {
      if (!ok || !target) return;
      runtime.audio.input(target.id, { kind: 'on', channel: 14, pitch, velocity: 108 });
      window.setTimeout(() => runtime.audio.input(target.id, { kind: 'off', channel: 14, pitch }), 550);
      setMessage('正在试听 ' + target.name + ' 的音色。');
    });
  }

  function openProject(id: string): void {
    const found = projects.find(item => item.id === id);
    if (found) activate(found, '已打开 ' + found.name);
  }

  async function importFile(file: File): Promise<void> {
    try {
      if (/\.midi?$/i.test(file.name)) {
        const result = importMidi(await file.arrayBuffer());
        const name = result.project.name.trim() || file.name.replace(/\.midi?$/i, '');
        activate({ ...result.project, name }, ['已导入 ' + file.name, ...result.warnings].join('\n'), true);
      } else {
        const value = decodeProject(await file.text());
        const exists = projects.some(item => item.id === value.id);
        activate(exists ? { ...value, id: crypto.randomUUID(), name: (value.name.slice(0, 95) + ' 副本') } : value,
          '已从备份打开工程', true);
      }
    } catch (error) {
      setMessage('导入失败。' + errorText(error));
    }
  }

  async function exportFile(format: Format): Promise<void> {
    if (exporting) return;
    const snapshot = current.current;
    const name = snapshot.name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').trim() || 'MIDI Sketch';
    try {
      if (format === 'wav') {
        setExporting(true);
        setMessage('正在离线渲染 WAV…');
        download(await exportWav(snapshot), 'audio/wav', name + '.wav');
        setMessage('已导出 WAV');
      } else if (format === 'midi') {
        download(exportMidi(snapshot), 'audio/midi', name + '.mid');
        setMessage(['已导出 MIDI', ...midiExportWarnings(snapshot)].join('\n'));
      } else {
        download(encodeProject(snapshot), 'application/json', name + '.msketch');
        setMessage('已下载可恢复的工程备份');
      }
    } catch (error) {
      setMessage('导出失败。' + errorText(error));
    } finally {
      setExporting(false);
    }
  }

  function accompany(style: Style): void {
    if (operating.current === 'playing' || operating.current === 'recording') pause();
    edit(addAccompaniment(current.current, style));
    setMessage('已添加独立伴奏轨道，可在钢琴卷帘中继续修改。');
  }

  function applyPreset(style: Style): void {
    const preset = soundPresets[style];
    changeTrack(activeTrack.current, preset.mix);
    setMessage('当前轨道已套用 ' + preset.name + '。');
  }

  const keys = useRef({
    down: (_event: KeyboardEvent) => {},
    up: (_event: KeyboardEvent) => {},
    blur: () => {},
  });
  keys.current.down = event => {
    if (loading || event.repeat || event.defaultPrevented || event.isComposing) return;
    const target = event.target as HTMLElement | null;
    if (target?.closest('input, textarea, select, [contenteditable="true"]')) return;
    const modifier = event.ctrlKey || event.metaKey;
    if (modifier && (event.code === 'KeyZ' || event.code === 'KeyY')) {
      event.preventDefault();
      history(event.shiftKey || event.code === 'KeyY' ? 'redo' : 'undo');
    } else if (!modifier && !event.altKey) {
      if (event.code === 'Space' && !target?.closest('button')) {
        event.preventDefault();
        if (operating.current === 'recording' || operating.current === 'playing') pause();
        else void begin(false);
      } else if (event.code === 'Escape') {
        if (!target?.closest('dialog')) stop();
      } else if (event.code === 'KeyR') {
        event.preventDefault();
        void begin(true);
      } else {
        const key = computerKeys.indexOf(event.code);
        if (key >= 0) {
          event.preventDefault();
          audition(60 + key, true);
        }
      }
    }
  };
  keys.current.up = event => {
    const key = computerKeys.indexOf(event.code);
    if (key >= 0) audition(60 + key, false);
  };
  keys.current.blur = () => {
    for (const pitch of auditioning.current) audition(pitch, false);
  };
  useEffect(() => {
    const down = (event: KeyboardEvent) => keys.current.down(event);
    const up = (event: KeyboardEvent) => keys.current.up(event);
    const blur = () => keys.current.blur();
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', blur);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', blur);
    };
  }, []);

  useEffect(() => {
    if (mode !== 'recording') return;
    const protect = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', protect);
    return () => window.removeEventListener('beforeunload', protect);
  }, [mode]);

  return loading
    ? <main aria-busy="true" style={{ padding: 32, color: '#eee', backgroundColor: '#15161b', minHeight: '100vh' }}>正在打开本地工程…</main>
    : <StudioView
      project={project}
      projects={projects}
      trackId={trackId}
      position={position}
      mode={mode}
      countingIn={countingIn}
      metronome={metronome}
      countIn={countIn}
      devices={device.devices}
      deviceId={device.deviceId}
      midiStatus={device.status}
      midiSignal={midiSignal}
      currentNotes={currentNotes}
      recordingNotes={recordingNotes}
      message={message}
      exporting={exporting}
      canUndo={past.current.length > 0 && mode !== 'recording'}
      canRedo={future.current.length > 0 && mode !== 'recording'}
      peak={track => runtime.audio.peak(track)}
      actions={{
        connectMidi,
        selectDevice: id => { void unlock(); manager.current?.select(id); },
        selectTrack, replaceNotes, changeTrack, addTrack, setProject,
        play: () => void begin(false),
        record: () => void begin(true),
        pause, stop, seek, audition, openProject, accompany, applyPreset, testSound,
        toggleMetronome: () => { pause(); setMetronome(!metronome); },
        toggleCountIn: () => setCountIn(!countIn),
        undo: () => history('undo'),
        redo: () => history('redo'),
        newProject: () => activate(createProject(), '已新建本地工程', true),
        demo: style => activate(createDemo(style), '已打开示例工程。点击播放试听。', true),
        importFile: file => void importFile(file),
        exportFile: format => void exportFile(format),
      }}
    />;
}
