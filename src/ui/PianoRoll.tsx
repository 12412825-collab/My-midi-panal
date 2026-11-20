import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent, MouseEvent, PointerEvent, ReactNode } from 'react';
import { BAR, MAX_TICK, PPQ, quantizeNotes } from '../project/model';
import type { Note, Track } from '../project/model';

const ROW_HEIGHT = 17;
const PITCH_WIDTH = 50;
const NOTE_NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
const BLACK_NOTES = new Set([1, 3, 6, 8, 10]);
const PITCHES = Array.from({ length: 128 }, (_, i) => 127 - i);
const DRUMS: Record<number, string> = {
  35: '底鼓', 36: '底鼓', 37: '边击', 38: '军鼓', 39: '拍手', 40: '军鼓',
  42: '闭合踩镲', 44: '踩镲', 46: '开镲', 49: '吊镲', 51: '叮叮镲',
};

export function noteName(pitch: number) {
  return NOTE_NAMES[pitch % 12] + (Math.floor(pitch / 12) - 1);
}

export function measureMarkers(bars: number, limit = 128) {
  const stride = Math.max(1, Math.ceil(bars / limit));
  return Array.from({ length: Math.ceil(bars / stride) }, (_, index) => {
    const bar = index * stride;
    return { bar, span: Math.min(stride, bars - bar) };
  });
}

export function pressKey(
  pitch: number,
  audition: (pitch: number, down: boolean) => void,
) {
  return {
    onPointerDown: (event: PointerEvent<HTMLButtonElement>) => {
      if (event.button !== 0) return;
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
      audition(pitch, true);
    },
    onLostPointerCapture: () => audition(pitch, false),
    onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => {
      if (![' ', 'Enter'].includes(event.key)) return;
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) audition(pitch, true);
    },
    onKeyUp: (event: KeyboardEvent<HTMLButtonElement>) => {
      if (![' ', 'Enter'].includes(event.key)) return;
      event.preventDefault();
      event.stopPropagation();
      audition(pitch, false);
    },
    onBlur: () => audition(pitch, false),
  };
}

interface PianoRollProps {
  track: Track;
  position: number;
  bars: number;
  currentNotes: number[];
  recordingNotes: Note[];
  locked: boolean;
  setNotes: (notes: Note[]) => void;
  seek: (tick: number) => void;
  audition: (pitch: number, down: boolean) => void;
}

interface Drag {
  pointer: number;
  mode: 'move' | 'resize';
  note: Note;
  x: number;
  y: number;
  moved: boolean;
  next?: Note;
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const sameNote = (a: Note, b: Note) => a.start === b.start && a.pitch === b.pitch && a.duration === b.duration;

export function PianoRoll({ track, position, bars, currentNotes, recordingNotes, locked, setNotes, seek, audition }: PianoRollProps) {
  const [selection, select] = useState<string>();
  const [division, setDivision] = useState<4 | 8 | 16>(16);
  const [zoom, setZoom] = useState(58);
  const [preview, setPreview] = useState<Note>();
  const [viewport, setViewport] = useState({ x: 0, y: 0, width: 1200, height: 360 });
  const scroller = useRef<HTMLDivElement>(null);
  const grid = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const active = track.notes.find(note => note.id === selection);
  const displayed = preview && active?.id === preview.id ? preview : active;
  const drums = track.instrument === 'drums';
  const step = BAR / division;
  const extent = Math.max(4, bars + 1);
  const beatWidth = Math.min(zoom, 8_000_000 / (extent * 4));
  const px = (ticks: number) => ticks * beatWidth / PPQ;
  const width = px(extent * BAR);
  const visibleNotes = useMemo(() => {
    const start = Math.max(0, viewport.x - 64) * PPQ / beatWidth;
    const end = (viewport.x + viewport.width + 64) * PPQ / beatWidth;
    const high = Math.min(127, 129 - Math.floor(viewport.y / ROW_HEIGHT));
    const low = Math.max(0, 124 - Math.floor((viewport.y + viewport.height) / ROW_HEIGHT));
    return track.notes.filter(note => note.start <= end && note.start + note.duration >= start && note.pitch <= high && note.pitch >= low);
  }, [track.notes, viewport, beatWidth]);
  const notes = visibleNotes.map(note => preview && note.id === preview.id ? preview : note);

  function readViewport() {
    const node = scroller.current;
    if (node) setViewport({ x: node.scrollLeft, y: node.scrollTop, width: node.clientWidth, height: node.clientHeight });
  }

  useLayoutEffect(() => {
    if (!scroller.current) return;
    const initial = track.notes.length ? track.notes[0].pitch : drums ? 44 : 60;
    scroller.current.scrollTop = Math.max(0, (127 - initial) * ROW_HEIGHT - ROW_HEIGHT * 5);
    readViewport();
    const observer = new ResizeObserver(readViewport);
    observer.observe(scroller.current);
    return () => observer.disconnect();
  // Each track keeps its initial register while notes are edited.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [track.id, drums]);

  useEffect(() => {
    const viewport = scroller.current;
    if (!viewport || position < 0) return;
    const x = position * beatWidth / PPQ;
    if (x > viewport.scrollLeft + viewport.clientWidth - PITCH_WIDTH - 18) {
      viewport.scrollLeft = Math.max(0, x - 32);
    } else if (x < viewport.scrollLeft - PITCH_WIDTH) {
      viewport.scrollLeft = Math.max(0, x - 32);
    }
  }, [position, beatWidth]);

  useEffect(() => {
    const node = scroller.current;
    if (!locked || !node) return;
    const pitch = currentNotes[0] ?? recordingNotes.at(-1)?.pitch;
    if (pitch === undefined) return;
    const y = (127 - pitch) * ROW_HEIGHT;
    if (y < node.scrollTop || y + ROW_HEIGHT > node.scrollTop + node.clientHeight - 24) {
      node.scrollTop = Math.max(0, y - Math.floor(node.clientHeight / 3));
    }
  }, [currentNotes, locked, recordingNotes]);

  function changeNote(id: string, patch: Partial<Note>) {
    if (locked) return;
    setNotes(track.notes.map(note => note.id === id ? { ...note, ...patch } : note));
  }

  function removeNote(id: string) {
    if (locked) return;
    setNotes(track.notes.filter(note => note.id !== id));
    select(undefined);
  }

  function insert(start: number, pitch: number) {
    if (locked) return;
    const note: Note = {
      id: crypto.randomUUID(),
      start: Math.min(MAX_TICK - step, start),
      pitch: clamp(pitch, 0, 127),
      duration: step,
      velocity: 96,
    };
    select(note.id);
    setNotes([...track.notes, note]);
  }

  function insertAtPointer(event: MouseEvent<HTMLDivElement>) {
    if (event.button !== 0 || event.target !== grid.current || !grid.current || locked) return;
    const rect = grid.current.getBoundingClientRect();
    const start = Math.max(0, Math.floor((event.clientX - rect.left) * PPQ / beatWidth / step) * step);
    const pitch = 127 - Math.floor((event.clientY - rect.top) / ROW_HEIGHT);
    insert(start, pitch);
  }

  function startDrag(event: PointerEvent<HTMLButtonElement>, note: Note) {
    event.stopPropagation();
    if (event.button !== 0) return;
    select(note.id);
    if (locked) return;
    event.currentTarget.focus({ preventScroll: true });
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = {
      pointer: event.pointerId,
      mode: (event.target as HTMLElement).dataset.resize === 'true' ? 'resize' : 'move',
      note,
      x: event.clientX,
      y: event.clientY,
      moved: false,
    };
  }

  function moveDrag(event: PointerEvent<HTMLDivElement>) {
    const gesture = drag.current;
    if (!gesture || gesture.pointer !== event.pointerId || locked) return;
    const dx = event.clientX - gesture.x;
    const dy = event.clientY - gesture.y;
    if (!gesture.moved && Math.hypot(dx, dy) < 3) return;
    gesture.moved = true;
    const resolution = event.altKey ? 1 : step;
    const delta = Math.round(dx * PPQ / beatWidth / resolution) * resolution;
    const next = gesture.mode === 'resize'
      ? { ...gesture.note, duration: clamp(gesture.note.duration + delta, 1, MAX_TICK - gesture.note.start) }
      : { ...gesture.note, start: clamp(gesture.note.start + delta, 0, MAX_TICK - gesture.note.duration), pitch: clamp(gesture.note.pitch - Math.round(dy / ROW_HEIGHT), 0, 127) };
    gesture.next = next;
    setPreview(next);
  }

  function endDrag(event: PointerEvent<HTMLDivElement>) {
    const gesture = drag.current;
    if (!gesture || gesture.pointer !== event.pointerId) return;
    drag.current = null;
    setPreview(undefined);
    if (event.type === 'pointerup' && gesture.next && !sameNote(gesture.note, gesture.next)) {
      changeNote(gesture.note.id, gesture.next);
    }
  }

  function noteKeyboard(event: KeyboardEvent<HTMLButtonElement>, note: Note) {
    if (locked || event.metaKey || event.ctrlKey) return;
    const patch: Partial<Note> = {};
    const key = event.key;
    if (key === 'Delete' || key === 'Backspace') {
      event.preventDefault();
      event.stopPropagation();
      removeNote(note.id);
      return;
    }
    if (key === 'ArrowUp' || key === 'ArrowDown') {
      patch.pitch = clamp(note.pitch + (key === 'ArrowUp' ? 1 : -1) * (event.shiftKey ? 12 : 1), 0, 127);
    } else if (key === 'ArrowLeft' || key === 'ArrowRight') {
      const amount = (key === 'ArrowRight' ? 1 : -1) * (event.altKey ? 1 : step);
      if (event.shiftKey) patch.duration = clamp(note.duration + amount, 1, MAX_TICK - note.start);
      else patch.start = clamp(note.start + amount, 0, MAX_TICK - note.duration);
    } else return;
    event.preventDefault();
    event.stopPropagation();
    changeNote(note.id, patch);
  }

  function renderNote(note: Note, inProgress = false): ReactNode {
    const selected = note.id === selection;
    const pitchLabel = drums && DRUMS[note.pitch] ? DRUMS[note.pitch] : noteName(note.pitch);
    const style = {
      left: px(note.start) + 1,
      width: Math.max(5, px(note.duration) - 2),
      top: (127 - note.pitch) * ROW_HEIGHT + 2,
      height: ROW_HEIGHT - 4,
      '--strength': .68 + note.velocity / 127 * .32,
    } as React.CSSProperties;
    if (inProgress) return <span key={note.id} className="piano-note live-note" style={style} aria-hidden="true" />;
    return <button
      type="button"
      key={note.id}
      data-testid="piano-note"
      data-pitch={note.pitch}
      data-start={note.start}
      data-duration={note.duration}
      data-velocity={note.velocity}
      className={'piano-note' + (selected ? ' selected' : '')}
      style={style}
      aria-label={pitchLabel + ' 音符，位置 ' + Math.round(note.start) + '，力度 ' + note.velocity}
      aria-pressed={selected}
      onClick={() => select(note.id)}
      onPointerDown={event => startDrag(event, note)}
      onKeyDown={event => noteKeyboard(event, note)}
    >
      <span>{pitchLabel}</span>
      <span data-resize="true" className="size-handle" title="拖动改变时长" />
    </button>;
  }

  return (
    <section className="panel piano-roll" aria-label="钢琴卷帘" style={{ '--track': track.color } as React.CSSProperties}>
      <div className="panel-line editor-header">
        <div className="panel-title"><span className="track-dot" /> <h2>钢琴卷帘</h2> <span className="editor-track">{track.name}</span></div>
        <div className="roll-controls">
          <select aria-label="网格分辨率" title="网格分辨率" value={division} onChange={event => setDivision(Number(event.target.value) as 4 | 8 | 16)}>
            <option value={4}>1/4</option><option value={8}>1/8</option><option value={16}>1/16</option>
          </select>
          <button className="button small" disabled={locked || !track.notes.length} onClick={() => {
            const result = quantizeNotes(active ? [active] : track.notes, division);
            setNotes(active ? track.notes.map(note => note.id === active.id ? result[0] : note) : result);
          }} title="按当前网格量化选中的音符；未选中时量化整轨">量化</button>
          <span className="control-separator" />
          <button className="button icon small" aria-label="缩小钢琴卷帘" disabled={zoom <= 29} onClick={() => setZoom(value => Math.max(29, value - 14))}>−</button>
          <button className="button icon small" aria-label="放大钢琴卷帘" disabled={zoom >= 112} onClick={() => setZoom(value => Math.min(112, value + 14))}>+</button>
        </div>
      </div>
      <div className="piano-scroll" ref={scroller} onScroll={readViewport}>
        <div className="piano-sheet" style={{ width: PITCH_WIDTH + width }}>
          <div className="piano-ruler">
            <span className="pitch-heading" aria-hidden="true">{drums ? '鼓组' : '音高'}</span>
            <div className="piano-measures" style={{ width }}>
              {measureMarkers(extent).map(({ bar, span }) => <button
                key={bar}
                type="button"
                aria-label={'定位到第 ' + (bar + 1) + ' 小节'}
                tabIndex={-1}
                title={'第 ' + (bar + 1) + ' 小节'}
                style={{ left: px(bar * BAR), width: px(span * BAR) }}
                onClick={() => seek(Math.min(MAX_TICK, bar * BAR))}
              >{bar + 1}</button>)}
              <span className="ruler-head" style={{ left: px(Math.max(0, position)) }} />
            </div>
          </div>
          <div className="piano-body">
            <div className="pitch-rail" aria-label="卷帘琴键">
              {PITCHES.map(pitch => (
                <button
                  key={pitch}
                  type="button"
                  tabIndex={pitch === 60 || (drums && Boolean(DRUMS[pitch])) ? 0 : -1}
                  aria-label={'试听 ' + (drums && DRUMS[pitch] ? DRUMS[pitch] : noteName(pitch))}
                  className={'pitch-key' + (BLACK_NOTES.has(pitch % 12) ? ' black' : ' white') + (currentNotes.includes(pitch) ? ' sounding' : '')}
                  style={{ height: ROW_HEIGHT }}
                  {...pressKey(pitch, audition)}
                >{drums ? DRUMS[pitch] : pitch % 12 === 0 ? noteName(pitch) : ''}</button>
              ))}
            </div>
            <div className="piano-grid" ref={grid} data-testid="piano-grid" role="region" aria-label="音符网格"
              style={{ width, height: ROW_HEIGHT * 128, '--step': px(step) + 'px', '--beat': beatWidth + 'px', '--bar': beatWidth * 4 + 'px' } as React.CSSProperties}
              onClick={insertAtPointer} onPointerMove={moveDrag} onPointerUp={endDrag} onPointerCancel={endDrag}
            >
              <div className="pitch-lines" aria-hidden="true">
                {PITCHES.map(pitch => <div key={pitch} className={BLACK_NOTES.has(pitch % 12) ? 'black-line' : pitch % 12 === 0 ? 'octave-line' : ''} style={{ height: ROW_HEIGHT }} />)}
              </div>
              {notes.map(note => renderNote(note))}
              {recordingNotes.map(note => renderNote(note, true))}
              <span className="piano-head" style={{ left: px(Math.max(0, position)) }} aria-hidden="true" />
            </div>
          </div>
        </div>
      </div>
      <div className="editor-footer">
        {displayed ? <>
          <span className="selected-note">{drums && DRUMS[displayed.pitch] ? DRUMS[displayed.pitch] : noteName(displayed.pitch)}</span>
          <label>力度 <input key={displayed.id + ':' + displayed.velocity} type="number" aria-label="力度"
            min={1} max={127} defaultValue={displayed.velocity} disabled={locked}
            onBlur={event => {
              const velocity = Number(event.currentTarget.value);
              if (Number.isInteger(velocity) && velocity >= 1 && velocity <= 127 && velocity !== displayed.velocity) {
                changeNote(displayed.id, { velocity });
              } else event.currentTarget.value = String(displayed.velocity);
            }}
            onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur(); }}
          /></label>
          <button className="button small delete-note" disabled={locked} onClick={() => removeNote(displayed.id)}>删除音符</button>
        </> : <span className="editor-hint">{locked ? '录制中的音符会显示在卷帘上' : '点击网格添加 · 拖动调整 · 拖动右边缘改时长'}</span>}
        <span className="note-count">{track.notes.length + recordingNotes.length} 个音符</span>
      </div>
    </section>
  );
}
