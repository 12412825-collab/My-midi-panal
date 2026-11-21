import { useEffect, useRef, useState } from 'react';
import type { DeviceState } from '../device';
import type { TraceEntry, TraceKind } from '../midi/trace';
import './device-diagnostics.css';

export interface HardwareInfo {
  device: DeviceState;
  padTrack: string;
  testResult: string;
  readAudioState: () => string;
  readTrace: () => readonly TraceEntry[];
}

const permissions: Record<DeviceState['permission'], string> = {
  granted: '已允许', prompt: '尚未授权', denied: '已阻止', unknown: '无法读取', unavailable: '当前浏览器不支持',
};
const labels: Record<TraceKind, string> = {
  'note-on': 'Note On', 'note-off': 'Note Off', sustain: 'Sustain', cc: 'CC', bend: 'Pitch Bend',
};

function traceValue(entry: TraceEntry): string {
  if (entry.kind === 'note-on' || entry.kind === 'note-off') return '音符 ' + entry.number + ' · 力度 ' + entry.value;
  if (entry.kind === 'sustain') return 'CC64 · ' + entry.value + (entry.value >= 64 ? ' · 踏板按下' : ' · 踏板松开');
  if (entry.kind === 'cc') return 'CC' + entry.number + ' · 值 ' + entry.value;
  return '值 ' + entry.value + ' / 16383 · 中心 8192';
}

function audioState(value: string): string {
  if (value === 'running') return '运行中 · running';
  if (value === 'suspended') return '已暂停 · suspended';
  if (value === 'closed') return '已关闭 · closed';
  if (value === 'interrupted') return '已中断 · interrupted';
  return '尚未启动';
}

export function DeviceDiagnostics({ hardware, peak, padStatus, close, connect, testSound }: {
  hardware: HardwareInfo;
  peak: () => number;
  padStatus: string;
  close: () => void;
  connect: () => void;
  testSound: () => void;
}) {
  const modal = useRef<HTMLDialogElement>(null);
  const readers = useRef({ hardware, peak });
  readers.current = { hardware, peak };
  const [live, setLive] = useState<{ peak: number; context: string; trace: readonly TraceEntry[] }>({
    peak: 0, context: hardware.readAudioState(), trace: hardware.readTrace().slice(0, 24),
  });
  useEffect(() => {
    const dialog = modal.current;
    dialog?.showModal();
    const update = () => {
      const current = readers.current;
      setLive({
        peak: current.peak(), context: current.hardware.readAudioState(),
        trace: current.hardware.readTrace().slice(0, 24),
      });
    };
    update();
    const interval = window.setInterval(update, 80);
    return () => {
      clearInterval(interval);
      if (dialog?.open) dialog.close();
    };
  }, []);
  const name = hardware.device.devices.find(port => port.id === hardware.device.deviceId)?.name ?? '未选择';
  const connected = hardware.device.state === 'connected';
  const db = live.peak > .000001 ? (20 * Math.log10(live.peak)).toFixed(1) + ' dBFS' : '无信号';
  return <dialog ref={modal} className="hardware-diagnostics" aria-labelledby="hardware-diagnostics-title"
    onCancel={event => { event.preventDefault(); close(); }}>
    <div className="diagnostics-heading">
      <h2 id="hardware-diagnostics-title">硬件诊断</h2>
      <button className="button" type="button" onClick={close}>关闭诊断</button>
    </div>
    <dl className="diagnostics-status">
      <div><dt>Web MIDI 权限</dt><dd data-testid="midi-permission">{permissions[hardware.device.permission]}</dd></div>
      <div><dt>输入设备</dt><dd data-testid="diagnostics-device">{name}</dd></div>
      <div><dt>连接状态</dt><dd>{hardware.device.status}</dd></div>
      <div><dt>音频状态</dt><dd data-testid="audio-context-state">{audioState(live.context)}</dd></div>
      <div><dt>实际主输出峰值</dt><dd data-testid="diagnostics-peak">{db}</dd></div>
      <div><dt>Pad 鼓轨</dt><dd>{padStatus}</dd></div>
    </dl>
    <div className="diagnostic-actions">
      <button className="button" type="button" onClick={connect}>{connected ? '断开 MIDI' : '连接 MIDI'}</button>
      <button className="button" type="button" onClick={testSound}>测试音频</button>
      <span role="status" data-testid="audio-test-result">{hardware.testResult}</span>
    </div>
    <h3>近期 MIDI 消息</h3>
    <div className="diagnostic-trace" data-testid="midi-trace" tabIndex={0} aria-label="近期 MIDI 消息">
      {live.trace.length ? <table>
        <thead><tr><th scope="col">事件</th><th scope="col">通道</th><th scope="col">数据</th><th scope="col">设备</th></tr></thead>
        <tbody>{live.trace.map(entry => <tr key={entry.sequence}>
          <td>{labels[entry.kind]}</td><td>{entry.channel}</td><td>{traceValue(entry)}</td><td>{entry.device}</td>
        </tr>)}</tbody>
      </table> : <p>等待 Note On、Note Off、CC、Sustain 或 Pitch Bend。</p>}
    </div>
    <details className="diagnostic-steps">
      <summary>实体琴键验收步骤</summary>
      <ol>
        <li>在独立 Edge 打开工作台，点击连接并在浏览器授权。确认设备是 SMK25 或 SMK25V2。</li>
        <li>轻、重各弹一次再松键。确认出现 Note On 和 Note Off，力度能变化。再踩放踏板、转旋钮和推弯音轮。</li>
        <li>点击测试音频，确认峰值跳动，并用扬声器或耳机听见声音。</li>
        <li>关闭诊断，用 MIDI Learn 绑定 Pad，并选择 Pad 鼓轨。保持钢琴轨选中，短录一段琴键与打击垫，再分别打开钢琴轨和鼓轨查看音符。</li>
      </ol>
    </details>
  </dialog>;
}
