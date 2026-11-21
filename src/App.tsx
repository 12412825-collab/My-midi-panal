import { useEffect, useRef, useState } from 'react';
import { AudioEngine, PlaybackScheduler, analyzeMix, recommendMix, renderWav, type MixAnalysis, type MixRecommendation } from './audio';
import { MidiDeviceManager, initialDeviceState, type DeviceState, type MidiControl } from './device';
import {
  InputRouter, QUICK_AUDITION_CHANNEL, SCREEN_CHANNEL, TEST_CHANNEL, drumTrack,
  isPadTarget, padLabels, padPitches, type InputSource, type RoutedInput,
} from './midi/routing';
import { createDirectorDemo } from './director';
import {
  MAX_BPM, MAX_TICK, MIN_BPM, PPQ, addAccompaniment, createDemo, createProject, createTrack, projectEnd,
  type Note, type Project, type Track,
} from './project/model';
import { RecordingEngine, type InputEvent } from './project/recording';
import { exportMidi, importMidi, midiExportWarnings } from './project/midi';
import { soundPresets } from './project/presets';
import { effectiveEffects, presetById, type TrackEffects } from './project/instrument-presets';
import { exportAiPackage, safeExportName, saveStems } from './project/handoff';
import { acceptProjectSnapshot, decodeProject, encodeProject, getActiveProject, getProjectRevision, getProjectSnapshot,
  importLegacyBrowserProject, knownProjectRevision, listLegacyBrowserProjects, listProjects, loadProject, requestProjectRestore,
  saveProject, saveStudioExport, setActiveProject, type ProjectSnapshot } from './project/storage';
import { StudioView } from './ui/StudioView';
import { RevisionReview } from './ui/RevisionReview';
import { MixQualityPanel } from './ui/MixQualityPanel';

type Mode = 'idle' | 'playing' | 'paused' | 'recording';
type Format = 'midi' | 'wav' | 'project' | 'stem' | 'ai';
type DirectorDemo = 'dreamy_post_punk_v1' | 'jazz_trio';
export type LearnTarget = keyof TrackEffects | 'space' | 'track-volume' | 'master-volume' | 'pad-kick' | 'pad-snare' | 'pad-hat';
type Style = 'chill' | 'funk' | 'pop';
type ProjectPatch = Partial<Pick<Project, 'name' | 'bpm' | 'masterVolume' | 'loop'>>;
type TrackPatch = Partial<Omit<Track, 'id' | 'notes'>>;

const computerKeys = ['KeyA', 'KeyW', 'KeyS', 'KeyE', 'KeyD', 'KeyF', 'KeyT', 'KeyG', 'KeyY', 'KeyH', 'KeyU', 'KeyJ', 'KeyK'];
const pitches = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
const pitchName = (pitch: number) => pitches[pitch % 12] + (Math.floor(pitch / 12) - 1);
const bounds = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));
const errorText = (error: unknown) => error instanceof Error ? error.message : String(error);
const dbText = (value: number | null) => value === null ? '静音' : value.toFixed(1) + ' dBFS';

const bindingsKey = 'midi-sketch-studio.mappings.v2';
const drumRouteKey = 'midi-sketch-studio.pad-routing.v1';
function readBindings(): Record<string, LearnTarget> {
  try { return JSON.parse(localStorage.getItem(bindingsKey) || '{}'); } catch { return {}; }
}

function readPadRoutes(): Record<string, string> {
  try {
    const settings = JSON.parse(localStorage.getItem(drumRouteKey) || '{}');
    if (settings && typeof settings === 'object') {
      return Object.fromEntries(Object.entries(settings).filter(([, value]) => typeof value === 'string')) as Record<string, string>;
    }
  } catch { /* Routing can still be used for this session. */ }
  return {};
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
  const [device, setDevice] = useState<DeviceState>(initialDeviceState);
  const manager = useRef<MidiDeviceManager | null>(null);
  const [padSelections, setPadSelections] = useState(readPadRoutes);
  const padRouting = useRef(padSelections);
  const [testResult, setTestResult] = useState('点击测试音频，检查主混音输出。');
  const testCounter = useRef(0);
  const testVoice = useRef<{ trackId: string; pitch: number } | null>(null);
  const [midiSignal, setMidiSignal] = useState('等待 MIDI 信号');
  const [currentNotes, setCurrentNotes] = useState<number[]>([]);
  const [router] = useState(() => new InputRouter());
  const auditioning = useRef(new Set<number>());
  const [recordingNotes, setRecordingNotes] = useState<Note[]>([]);
  const take = useRef<{ engines: Map<string, RecordingEngine>; track: string } | null>(null);
  const [message, setMessage] = useState('');
  const [saveState, setSaveState] = useState('打开本地工程');
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [learning, setLearning] = useState<LearnTarget | null>(null);
  const learnRef = useRef<LearnTarget | null>(null);
  const [bindings, setBindings] = useState(readBindings);
  const mappings = useRef(bindings);
  const [legacy, setLegacy] = useState<Project[] | null>(null);
  const [mixReview, setMixReview] = useState<{ original: Project; analysis: MixAnalysis; recommendation: MixRecommendation | null } | null>(null);
  const [mixTake, setMixTake] = useState<'before' | 'after'>('before');
  const writes = useRef<Promise<unknown>>(Promise.resolve());
  const pendingWrites = useRef(0);
  const loadedDraft = useRef<Project | null>(null);
  const [unsaved, setUnsaved] = useState(false);
  const [incomingRevision, setIncomingRevision] = useState<ProjectSnapshot | null>(null);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [reviewBusy, setReviewBusy] = useState(false);
  const past = useRef<Project[]>([]);
  const future = useRef<Project[]>([]);
  const lastEdit = useRef<{ key: string; time: number } | null>(null);
  const runningId = useRef(0);
  const starting = useRef(false);
  const handlers = useRef({
    input: (_event: InputEvent, _time: number) => {},
    control: (_event: MidiControl) => {},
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
    activeTrack.current = id;
    setTrack(id);
    setCurrentNotes(router.activePitches(id));
  }

  function queueSave(value: Project, activate = false): void {
    pendingWrites.current++;
    setUnsaved(true);
    setSaveState('保存到项目磁盘…');
    setProjects(list => [value, ...list.filter(item => item.id !== value.id)].sort((a, b) => b.updatedAt - a.updatedAt));
    writes.current = writes.current.catch(() => {}).then(async () => {
      await saveProject(value);
      if (current.current === value) {
        loadedDraft.current = value;
        setUnsaved(false);
        setSaveState('已保存到工作盘');
      }
      if (activate) await setActiveProject(value.id);
    }).catch(error => {
      if (current.current.id === value.id) setSaveState('保存失败');
      setMessage('自动保存失败。磁盘上的旧版本已保留。' + errorText(error));
    }).finally(() => {
      pendingWrites.current--;
    });
  }

  function installProject(value: Project, save = true, activate = false): void {
    current.current = value;
    setProjectValue(value);
    runtime.audio.sync(value);
    if (save) queueSave(value, activate);
    else {
      loadedDraft.current = value;
      setUnsaved(false);
    }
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
    setIncomingRevision(null);
    setReviewOpen(false);
    installProject(isNew ? { ...value, updatedAt: Date.now() } : value, true, true);
    selectTrack(value.tracks[0].id);
    setMessage(note);
  }

  function releaseLive(source?: 'hardware'): void {
    const releases = router.release(source);
    if (source === 'hardware') {
      for (const { trackId, event } of releases) runtime.audio.input(trackId, event);
      for (let channel = 0; channel < 16; channel++) {
        runtime.audio.pitchBend(channel, 8192);
        runtime.audio.modulate(channel, 0);
      }
    } else {
      runtime.audio.panic();
      auditioning.current.clear();
    }
    setCurrentNotes(router.activePitches(activeTrack.current));
  }

  function selectPadTrack(id: string): void {
    const value = current.current;
    if (id !== 'auto' && id !== 'off' && value.tracks.find(track => track.id === id)?.instrument !== 'drums') return;
    const next = { ...padRouting.current, [value.id]: id };
    padRouting.current = next;
    setPadSelections(next);
    try { localStorage.setItem(drumRouteKey, JSON.stringify(next)); } catch { /* Keep the live selection. */ }
  }

  function receive(event: InputEvent, source: InputSource, timeStamp?: number, monitor = true,
    pad?: { trackId?: string; pitch: number }): RoutedInput[] {
    const target = take.current?.track || activeTrack.current;
    const actions = router.route(event, source, target, pad);
    if (event.kind !== 'sustain') setCurrentNotes(router.activePitches(activeTrack.current));
    if (source === 'hardware') {
      if (event.kind === 'on' && !pad) setMidiSignal(pitchName(event.pitch) + ' · 力度 ' + event.velocity);
      else if (event.kind === 'sustain') setMidiSignal(event.value >= 64 ? '延音踏板按下' : '延音踏板松开');
    }
    const recording = take.current;
    if (recording && !runtime.scheduler.countingIn) {
      const lagMs = timeStamp === undefined ? 0 : bounds(performance.now() - timeStamp, 0, 150);
      const tick = Math.max(cursor.current, Math.round(runtime.scheduler.position - lagMs * PPQ * current.current.bpm / 60_000));
      for (const action of actions) {
        const track = current.current.tracks.find(item => item.id === action.trackId);
        if (!track || track.locked) continue;
        let engine = recording.engines.get(action.trackId);
        if (!engine && action.event.kind !== 'off') {
          engine = new RecordingEngine();
          recording.engines.set(action.trackId, engine);
        }
        engine?.input(action.event, tick);
      }
    }
    if (monitor) {
      for (const action of actions) if (action.monitor) runtime.audio.input(action.trackId, action.event);
    }
    return actions;
  }

  function armLearn(target: LearnTarget | null): void {
    learnRef.current = target;
    setLearning(target);
  }

  function bindControl(key: string, target: LearnTarget): void {
    const next = Object.fromEntries(Object.entries(mappings.current).filter(([, value]) => value !== target));
    next[key] = target;
    mappings.current = next;
    setBindings(next);
    try { localStorage.setItem(bindingsKey, JSON.stringify(next)); } catch { /* Keep mappings for the session. */ }
    armLearn(null);
    setMessage('已将收到的 MIDI 控件绑定到 ' + target);
  }

  handlers.current.input = (event, time) => {
    if (event.kind !== 'sustain') {
      const key = 'Note ' + (event.channel + 1) + '/' + event.pitch;
      if (event.kind === 'on' && isPadTarget(learnRef.current)) bindControl(key, learnRef.current);
      const binding = mappings.current[key];
      if (isPadTarget(binding)) {
        const value = current.current;
        const target = drumTrack(value, padRouting.current[value.id] ?? 'auto');
        if (event.kind === 'on') {
          setMidiSignal('Pad ' + padLabels[binding] + ' · 力度 ' + event.velocity +
            (target ? ' → ' + target.name : ' · 未选择鼓轨'));
        }
        receive(event, 'hardware', time, true, { trackId: target?.id, pitch: padPitches[binding] });
        return;
      }
    }
    receive(event, 'hardware', time);
  };
  handlers.current.control = event => {
    if (event.type === 'bend') {
      runtime.audio.pitchBend(event.channel, event.value);
      return;
    }
    if (event.number === 64) return;
    if (event.number === 1) runtime.audio.modulate(event.channel, event.value);
    const key = 'CC ' + (event.channel + 1) + '/' + event.number;
    if (learnRef.current && !learnRef.current.startsWith('pad-')) bindControl(key, learnRef.current);
    const binding = mappings.current[key];
    const value = event.value / 127;
    const track = current.current.tracks.find(item => item.id === activeTrack.current);
    if (!binding || !track) return;
    if (binding === 'master-volume') setProject({ masterVolume: value });
    else if (binding === 'track-volume') changeTrack(track.id, { volume: value });
    else if (binding === 'space') changeTrack(track.id, { reverb: value * .68, effects: { ...track.effects, delay: value * .52 } });
    else if (!binding.startsWith('pad-')) changeTrack(track.id, { effects: { ...track.effects, [binding]: value } });
    setMidiSignal(key + ' · ' + event.value);
  };
  handlers.current.lost = reason => {
    if (operating.current === 'recording') pause({ preserveScreen: true });
    releaseLive('hardware');
    setMidiSignal('等待 MIDI 信号');
    if (reason === 'disconnect') setMessage('MIDI 已断开。悬挂的声音已释放。');
  };

  useEffect(() => {
    let alive = true;
    const deviceManager = new MidiDeviceManager(setDevice, (event, time) => handlers.current.input(event, time),
      reason => handlers.current.lost(reason));
    deviceManager.control = event => handlers.current.control(event);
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
          setSaveState('已从工作盘打开');
        } else {
          installProject(current.current, true, true);
        }
      } catch (error) {
        if (alive) {
          setSaveState('磁盘服务不可用');
          setMessage('无法读取工作盘工程。当前内存修改可暂留在页面。' + errorText(error));
        }
      } finally {
        if (alive) setLoading(false);
      }
    })();
    void deviceManager.watchPermission();
    return () => {
      alive = false;
      testCounter.current++;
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
        if (take.current) {
          const recorder = take.current.engines.get(take.current.track);
          if (recorder) setRecordingNotes(recorder.preview(Math.max(0, tick)));
        }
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
    const captured = new Map(Array.from(recording.engines, ([id, engine]) => [id, engine.finish(Math.round(tick))]));
    const value = current.current;
    let noteCount = 0;
    let trackCount = 0;
    const tracks = value.tracks.map(track => {
      const notes = captured.get(track.id);
      if (!notes?.length || track.locked) return track;
      noteCount += notes.length;
      trackCount++;
      return { ...track, notes: [...track.notes, ...notes].sort((a, b) => a.start - b.start || a.pitch - b.pitch) };
    });
    if (!noteCount) {
      setMessage('这次没有录到音符。');
      return;
    }
    edit({ ...value, tracks });
    setMessage('本次录制添加了 ' + noteCount + ' 个音符' +
      (trackCount > 1 ? '，分布在 ' + trackCount + ' 条轨道' : '') + '，已加入自动保存队列。');
  }

  function stop(): void {
    runningId.current++;
    starting.current = false;
    finishTake(runtime.scheduler.position);
    runtime.scheduler.stop();
    runtime.audio.sync(current.current);
    setMode('idle');
    setCountingIn(false);
    moveCursor(0);
    releaseLive();
  }

  function pause(options: { preserveScreen?: boolean } = {}): void {
    if (operating.current !== 'playing' && operating.current !== 'recording') return;
    runningId.current++;
    const tick = starting.current ? cursor.current : runtime.scheduler.pause();
    starting.current = false;
    finishTake(tick);
    runtime.audio.sync(current.current);
    setMode('paused');
    setCountingIn(false);
    moveCursor(tick);
    if (!options.preserveScreen) releaseLive();
  }

  async function begin(record: boolean): Promise<void> {
    if (starting.current) return;
    if (operating.current === 'playing' && !record) return;
    if (operating.current === 'recording') {
      pause();
      if (record) return;
    }
    if (operating.current === 'playing') pause();
    if (record && current.current.tracks.find(track => track.id === activeTrack.current)?.locked) {
      setMessage('当前轨道已锁定。解锁或选择其他轨道后即可录制。');
      return;
    }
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
      take.current = { engines: new Map([[activeTrack.current, new RecordingEngine()]]), track: activeTrack.current };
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
    const target = current.current.tracks.find(item => item.id === id);
    if (target?.locked && (Object.keys(patch).length !== 1 || patch.locked !== false)) {
      setMessage('轨道已锁定。解锁后可修改音色、混音或音符。');
      return;
    }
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
    if (current.current.tracks.find(track => track.id === id)?.locked) return;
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
      const event: InputEvent = { kind: 'on', channel: SCREEN_CHANNEL, pitch, velocity: 98 };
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
          runtime.audio.input(target, { ...event, channel: QUICK_AUDITION_CHANNEL });
          window.setTimeout(() => runtime.audio.input(target, { kind: 'off', pitch, channel: QUICK_AUDITION_CHANNEL }), 110);
        }
      });
    } else {
      if (!auditioning.current.delete(pitch)) return;
      receive({ kind: 'off', channel: SCREEN_CHANNEL, pitch }, 'screen');
    }
  }

  function testSound(): void {
    const target = current.current.tracks.find(track => track.id === activeTrack.current);
    const pitch = target?.instrument === 'drums' ? 36 : target?.instrument === 'bass' ? 43 : 60;
    const token = ++testCounter.current;
    if (testVoice.current) {
      runtime.audio.input(testVoice.current.trackId, { kind: 'off', channel: TEST_CHANNEL, pitch: testVoice.current.pitch });
      testVoice.current = null;
    }
    setTestResult('正在启动音频…');
    void unlock().then(ok => {
      if (token !== testCounter.current) return;
      if (!ok || !target) {
        setTestResult('音频未启动，请在独立 Edge 中点击试听。');
        return;
      }
      runtime.audio.input(target.id, { kind: 'on', channel: TEST_CHANNEL, pitch, velocity: 108 });
      testVoice.current = { trackId: target.id, pitch };
      window.setTimeout(() => {
        if (token !== testCounter.current) return;
        runtime.audio.input(target.id, { kind: 'off', channel: TEST_CHANNEL, pitch });
        testVoice.current = null;
      }, 520);
      setMessage('正在试听 ' + target.name + ' 的音色。');
      setTestResult('正在试听 ' + target.name + '…');
      const started = performance.now();
      let peak = 0;
      const sample = (now: number) => {
        if (token !== testCounter.current) return;
        peak = Math.max(peak, runtime.audio.peak());
        if (now - started < 650) {
          requestAnimationFrame(sample);
          return;
        }
        setTestResult(peak > .0001
          ? '已测得输出峰值 ' + (20 * Math.log10(peak)).toFixed(1) + ' dBFS'
          : '主输出没有测到信号。检查主音量、静音及独奏设置。');
      };
      requestAnimationFrame(sample);
    });
  }

  function openProject(id: string): void {
    void (async () => {
      try {
        await writes.current;
        const found = await loadProject(id);
        if (!found) throw new Error('找不到该工程。');
        activate(found, '已打开 ' + found.name);
      } catch (error) { setMessage('打开失败。' + errorText(error)); }
    })();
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
    const name = safeExportName(snapshot.name);
    setExporting(true);
    try {
      if (format === 'wav') {
        setMessage('正在离线渲染 WAV…');
        const rendered = await renderWav(snapshot);
        const saved = await saveStudioExport(name + '.wav', 'wav', rendered.bytes);
        setMessage('已导出 WAV · ' + saved.path + '\n峰值 ' + dbText(rendered.peakDbfs));
      } else if (format === 'midi') {
        const saved = await saveStudioExport(name + '.mid', 'midi', exportMidi(snapshot));
        setMessage(['已导出 MIDI · ' + saved.path, ...midiExportWarnings(snapshot)].join('\n'));
      } else if (format === 'project') {
        const saved = await saveStudioExport(name + '.msketch', 'project', encodeProject(snapshot));
        setMessage('已备份工程 · ' + saved.path);
      } else if (format === 'stem') {
        const files = await saveStems(snapshot, setMessage);
        setMessage('已导出 ' + files.length + ' 个分轨 · ' + files[0]?.path);
      } else {
        const saved = await exportAiPackage(snapshot, setMessage);
        setMessage('已保存 AI 创作包 · ' + saved.path);
      }
    } catch (error) {
      setMessage('导出失败。' + errorText(error));
    } finally {
      setExporting(false);
    }
  }

  function applyDirector(value: Project): void {
    if (value.id !== current.current.id) return;
    if (operating.current === 'recording') {
      setMessage('结束录制后请重新预览并应用编曲。');
      return;
    }
    stop();
    edit(value);
    setMessage('已应用编曲。撤销可恢复整次修改。');
  }

  function listenCandidate(value: Project): void {
    if (operating.current === 'recording') return;
    stop();
    const token = ++runningId.current;
    starting.current = true;
    void (async () => {
      if (!await unlock() || token !== runningId.current) {
        if (token === runningId.current) starting.current = false;
        return;
      }
      setMode('playing');
      await runtime.scheduler.start(value, { position: 0, metronome: false, countIn: false, record: false, onEnd: () => {
        if (token !== runningId.current) return;
        setMode('idle');
        runtime.audio.sync(current.current);
      } });
      if (token === runningId.current) starting.current = false;
    })().catch(problem => {
      if (token !== runningId.current) return;
      stop();
      setMessage('试听失败。' + errorText(problem));
    });
  }

  useEffect(() => {
    if (loading) return;
    const id = project.id;
    let disposed = false;
    let checking = false;
    const check = async () => {
      if (disposed || checking || document.hidden || pendingWrites.current || !knownProjectRevision(id)) return;
      checking = true;
      try {
        const version = await getProjectRevision(id);
        if (!version || version <= knownProjectRevision(id) || pendingWrites.current) return;
        const snapshot = await getProjectSnapshot(id);
        if (!disposed && current.current.id === id && snapshot && snapshot.revision > knownProjectRevision(id)) {
          setIncomingRevision(previous => previous?.revision === snapshot.revision ? previous : snapshot);
        }
      } catch { /* Autosave and manual refresh surface service errors. */ }
      finally { checking = false; }
    };
    const timer = window.setInterval(() => void check(), 2200);
    const onFocus = () => void check();
    window.addEventListener('focus', onFocus);
    return () => { disposed = true; clearInterval(timer); window.removeEventListener('focus', onFocus); };
  }, [project.id, loading]);

  function installDiskRevision(snapshot: ProjectSnapshot, note: string): void {
    const value = acceptProjectSnapshot(snapshot);
    stop();
    past.current = [];
    future.current = [];
    lastEdit.current = null;
    installProject(value, false);
    if (!value.tracks.some(track => track.id === activeTrack.current)) selectTrack(value.tracks[0].id);
    setProjects(list => [value, ...list.filter(item => item.id !== value.id)]);
    setIncomingRevision(null);
    setSaveState('已从工作盘打开');
    setMessage(note);
  }

  const isRecordingNow = () => operating.current === 'recording';

  async function refreshFromDisk(): Promise<void> {
    const id = current.current.id;
    try {
      await writes.current;
      const snapshot = await getProjectSnapshot(id);
      if (current.current.id !== id) return;
      if (!snapshot) throw new Error('工作盘未找到该工程。');
      if (snapshot.revision > knownProjectRevision(id)) {
        setIncomingRevision(snapshot);
        setReviewOpen(true);
      } else setMessage('当前工程已是最新磁盘修订。');
    } catch (problem) { setMessage('刷新失败。' + errorText(problem)); }
  }

  async function acceptIncoming(snapshot: ProjectSnapshot): Promise<void> {
    const draft = current.current;
    if (reviewBusy || pendingWrites.current || draft !== loadedDraft.current || isRecordingNow() || draft.id !== snapshot.project.id) return;
    setReviewBusy(true);
    try {
      const latest = await getProjectSnapshot(draft.id);
      if (!latest) throw new Error('工作盘未找到该工程。');
      if (latest.revision !== snapshot.revision || current.current !== draft || pendingWrites.current || isRecordingNow()) {
        if (current.current.id === draft.id) setIncomingRevision(latest);
        setMessage('编辑或磁盘版本已变动，请重新比较。');
        return;
      }
      installDiskRevision(latest, '已接受磁盘修订 ' + latest.revision + '。');
    } catch (problem) { setMessage('接受失败。' + errorText(problem)); }
    finally { setReviewBusy(false); }
  }

  async function keepLocalDraft(): Promise<void> {
    if (reviewBusy || pendingWrites.current || isRecordingNow()) return;
    const draft = current.current;
    const copy = { ...draft, id: crypto.randomUUID(), name: (draft.name.slice(0, 86) + ' · 我的副本'), updatedAt: Date.now() };
    setReviewBusy(true);
    try {
      await saveProject(copy);
      setProjects(list => [copy, ...list.filter(item => item.id !== copy.id)]);
      if (current.current !== draft || isRecordingNow()) {
        setMessage('已保存副本。此后发生的编辑仍留在当前窗口。');
        return;
      }
      await setActiveProject(copy.id);
      if (current.current !== draft || isRecordingNow()) return;
      stop();
      installProject(copy, false);
      past.current = [];
      future.current = [];
      lastEdit.current = null;
      setIncomingRevision(null);
      setReviewOpen(false);
      setSaveState('已保存到工作盘');
      setMessage('已将我的版本保存为新工程。原工程的磁盘修订仍保留。');
    } catch (problem) { setMessage('无法保存副本。' + errorText(problem)); }
    finally { setReviewBusy(false); }
  }

  async function restoreRevision(revision: number): Promise<void> {
    const draft = current.current;
    if (reviewBusy || pendingWrites.current || draft !== loadedDraft.current || isRecordingNow()) return;
    setReviewBusy(true);
    try {
      const restored = await requestProjectRestore(draft.id, revision);
      if (current.current === draft && !pendingWrites.current && !isRecordingNow()) {
        installDiskRevision(restored, '已将修订 ' + revision + ' 恢复为新修订 ' + restored.revision + '。');
      } else if (current.current.id === draft.id) setIncomingRevision(restored);
    } catch (problem) { setMessage('恢复失败。' + errorText(problem)); }
    finally { setReviewBusy(false); }
  }

  async function scanLegacy(): Promise<void> {
    try { setLegacy(await listLegacyBrowserProjects()); }
    catch (problem) { setMessage('读取旧版浏览器工程失败。' + errorText(problem)); }
  }

  async function migrateLegacy(id: string): Promise<void> {
    try {
      const value = await importLegacyBrowserProject(id);
      activate(value, '已复制到工作盘。旧浏览器工程仍可使用。', true);
    } catch (problem) { setMessage('复制失败。' + errorText(problem)); }
  }

  function listenMix(choice: 'before' | 'after'): void {
    if (!mixReview || mixReview.original !== current.current || isRecordingNow()) {
      setMessage('请结束录制，并生成当前工程的混音建议后试听。');
      return;
    }
    const draft = choice === 'before' ? mixReview.original : mixReview.recommendation?.project;
    if (draft) {
      setMixTake(choice);
      listenCandidate(draft);
      setMessage(choice === 'before' ? '试听 A · 原混音' : '试听 B · 建议混音');
    } else setMessage('请先点击「建议混音」生成 B 版本。');
  }

  async function autoMix(action: 'measure' | 'recommend' | 'compare'): Promise<void> {
    if (action === 'compare') {
      listenMix(mixTake === 'after' || !mixReview?.recommendation ? 'before' : 'after');
      return;
    }
    if (exporting || isRecordingNow()) return;
    const snapshot = current.current;
    setExporting(true);
    try {
      setMessage(action === 'measure' ? '正在测量实际音频…' : '正在渲染原混音与建议混音…');
      const suggestion = action === 'recommend' ? await recommendMix(snapshot) : null;
      const analysis = suggestion?.before ?? await analyzeMix(snapshot);
      if (current.current !== snapshot || isRecordingNow()) {
        setMessage('测量期间工程有改动，请重新测量。');
        return;
      }
      setMixTake('before');
      setMixReview({ original: snapshot, analysis, recommendation: suggestion });
      setMessage(suggestion ? '建议混音已就绪。可先试听 A/B，再决定应用。' : '混音测量已就绪。');
    } catch (problem) { setMessage('测量失败。' + errorText(problem)); }
    finally { setExporting(false); }
  }

  function applyMixRecommendation(): void {
    if (!mixReview?.recommendation || mixReview.original !== current.current || isRecordingNow()) return;
    stop();
    edit(mixReview.recommendation.project);
    setMessage('已应用建议混音。可撤销，原磁盘修订也保留。');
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
    if (target?.closest('input, textarea, select, [contenteditable="true"], dialog.hardware-diagnostics')) return;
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
    if (mode !== 'recording' && !unsaved) return;
    const protect = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', protect);
    return () => window.removeEventListener('beforeunload', protect);
  }, [mode, unsaved]);

  return loading
    ? <main aria-busy="true" style={{ padding: 32, color: '#eee', backgroundColor: '#15161b', minHeight: '100vh' }}>正在打开本地工程…</main>
    : <StudioView
      project={project}
      revisionReview={<RevisionReview key={project.id} project={project} known={knownProjectRevision(project.id)}
        incoming={incomingRevision?.project.id === project.id ? incomingRevision : null}
        unsaved={unsaved} blocked={reviewBusy || mode === 'recording' || saveState === '保存到项目磁盘…'}
        open={reviewOpen} onOpen={setReviewOpen}
        onAccept={() => incomingRevision && void acceptIncoming(incomingRevision)}
        onCopy={() => void keepLocalDraft()} onPreview={() => incomingRevision && listenCandidate(incomingRevision.project)}
        onRestore={revision => void restoreRevision(revision)} />}
      mixReview={mixReview?.original.id === project.id ? <MixQualityPanel analysis={mixReview.analysis}
        recommendation={mixReview.recommendation} selected={mixTake} stale={mixReview.original !== project}
        onListen={listenMix} onApply={applyMixRecommendation} /> : null}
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
      hardware={{
        device, testResult,
        padTrack: padSelections[project.id] ?? 'auto',
        readAudioState: () => runtime.audio.contextState,
        readTrace: () => manager.current?.trace ?? [],
      }}
      currentNotes={currentNotes}
      recordingNotes={recordingNotes}
      message={message}
      exporting={exporting}
      saveState={saveState}
      legacy={legacy}
      learning={learning}
      bindings={bindings}
      canUndo={past.current.length > 0 && mode !== 'recording'}
      canRedo={future.current.length > 0 && mode !== 'recording'}
      peak={track => runtime.audio.peak(track)}
      actions={{
        connectMidi,
        selectPadTrack,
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
        applyDirector,
        auditionProject: listenCandidate,
        directorDemo: (id: DirectorDemo) => activate(createDirectorDemo(id), '已打开可编辑的原创示例。', true),
        selectPreset: (id, preset) => {
          const entry = presetById(preset);
          if (entry) changeTrack(id, { instrument: entry.instrument, preset: entry.id });
        },
        setMacro: (id, key, value) => {
          const track = current.current.tracks.find(item => item.id === id);
          if (!track) return;
          if (key === 'space') changeTrack(id, { reverb: value * .68, effects: { ...effectiveEffects(track), delay: value * .52 } });
          else changeTrack(id, { effects: { ...track.effects, [key]: value } });
        },
        learn: armLearn,
        refreshDisk: () => void refreshFromDisk(),
        scanLegacy: () => void scanLegacy(),
        migrateLegacy: id => void migrateLegacy(id),
        autoMix: action => void autoMix(action),
      }}
    />;
}
