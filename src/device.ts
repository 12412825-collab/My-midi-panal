import { parseMidi, type InputEvent } from './project/recording';

export interface DeviceInfo { id: string; name: string }

export type MidiControl =
  | { type: 'cc'; channel: number; number: number; value: number }
  | { type: 'bend'; channel: number; value: number };

export interface DeviceState {
  devices: DeviceInfo[];
  deviceId: string;
  state: 'idle' | 'requesting' | 'connected' | 'waiting' | 'error';
  status: string;
}

const initialState: DeviceState = { devices: [], deviceId: '', state: 'idle', status: '等待连接' };
const portName = (port: MIDIInput) => port.name?.trim() || 'MIDI 输入';

export class MidiDeviceManager {
  private access?: MIDIAccess;
  private active?: MIDIInput;
  private opening?: MIDIInput;
  private preferred?: DeviceInfo & { siblings: Set<string> };
  private pending?: Promise<MIDIAccess>;
  private requestTimer?: ReturnType<typeof setTimeout>;
  private wanted = false;
  private disposed = false;
  private generation = 0;
  private info = initialState;
  control?: (event: MidiControl) => void;

  constructor(
    private onState: (state: DeviceState) => void,
    private onEvent: (event: InputEvent, timeStamp: number) => void,
    private onLost: (reason: 'disconnect' | 'switch') => void,
    private request = () => navigator.requestMIDIAccess({ sysex: false }),
    private supported = () => typeof navigator.requestMIDIAccess === 'function',
  ) {}

  get snapshot(): DeviceState { return this.info; }

  connect(): void {
    if (this.disposed) return;
    if (!this.supported()) {
      this.publish('error', '当前浏览器没有 Web MIDI。可使用 Windows Edge 或屏幕钢琴。');
      return;
    }
    this.wanted = true;
    if (this.access) {
      this.refresh();
      return;
    }
    if (this.pending) {
      this.publish('waiting', '授权尚未完成。请在 Edge 的 MIDI 权限提示选择允许。');
      return;
    }
    this.publish('requesting', '请在浏览器中允许 MIDI 访问');
    this.requestTimer = setTimeout(() => {
      if (this.wanted && this.pending) {
        this.publish('waiting', '等待浏览器授权。若右侧没有弹窗，请在独立 Edge 中打开本机地址。');
      }
    }, 7000);
    try { this.pending = this.request(); }
    catch (error) { this.pending = Promise.reject(error); }
    void this.pending.then(access => {
      if (this.disposed) return;
      this.access = access;
      this.access.addEventListener('statechange', this.refresh);
      this.refresh();
    }, error => {
      if (this.disposed || !this.wanted) return;
      this.publish('error', error?.name === 'NotAllowedError' || error?.name === 'SecurityError'
        ? 'MIDI 授权未通过。请在 Edge 的站点权限中允许 MIDI。'
        : '读取 MIDI 失败。检查设备后可重试。');
    }).finally(() => {
      this.pending = undefined;
      clearTimeout(this.requestTimer);
    });
  }

  select(id: string): void {
    if (!id) {
      this.disconnect();
      return;
    }
    const input = this.ports().find(port => port.id === id);
    if (!input) return;
    this.remember(input);
    this.wanted = true;
    this.refresh();
  }

  disconnect(): void {
    this.wanted = false;
    const previous = this.release();
    if (previous) this.onLost('disconnect');
    this.publish('idle', '已断开 MIDI');
  }

  dispose(): void {
    this.disposed = true;
    this.wanted = false;
    clearTimeout(this.requestTimer);
    this.access?.removeEventListener('statechange', this.refresh);
    this.release();
  }

  private ports(): MIDIInput[] {
    const ports = Array.from(this.access?.inputs.values() ?? []).filter(port => port.state === 'connected');
    const priority = (name: string) => /^SMK[\s-]*25(?:\s*V2)?$/i.test(name) ? 0 : /smk[\s-]*25|m[- ]?vave/i.test(name) ? 1 : 2;
    return ports.sort((a, b) => priority(portName(a)) - priority(portName(b)) || portName(a).localeCompare(portName(b)));
  }

  private publish(state: DeviceState['state'], status: string): void {
    const ports = this.ports();
    const next: DeviceState = {
      devices: ports.map(port => ({ id: port.id, name: portName(port) })),
      deviceId: this.active?.id || this.opening?.id || '',
      state,
      status,
    };
    this.info = next;
    this.onState(next);
  }

  private refresh = (): void => {
    if (this.disposed) return;
    if (!this.wanted) {
      this.publish('idle', '等待连接');
      return;
    }
    const ports = this.ports();
    const preferred = this.preferred;
    const port = preferred
      ? ports.find(candidate => candidate.id === preferred.id)
        || ports.find(candidate => portName(candidate) === preferred.name && !preferred.siblings.has(candidate.id))
      : ports[0];
    if (!port) {
      const previous = this.release();
      if (previous) this.onLost('disconnect');
      this.publish('waiting', preferred ? '等待 ' + preferred.name + ' 重连' : '未发现 MIDI 输入。蓝牙已配对时，也可试 USB 直连。');
      return;
    }
    if (port === this.active) {
      this.publish('connected', '已连接 ' + portName(port));
      return;
    }
    if (port === this.opening) {
      this.publish('requesting', '正在打开 ' + portName(port));
      return;
    }
    void this.bind(port);
  };

  private async bind(port: MIDIInput): Promise<void> {
    const previous = this.release();
    if (previous) this.onLost(previous.state === 'connected' ? 'switch' : 'disconnect');
    const generation = this.generation;
    this.opening = port;
    if (this.preferred?.id !== port.id) this.remember(port);
    this.publish('requesting', '正在打开 ' + portName(port));
    try {
      await port.open();
      if (generation !== this.generation || this.disposed) return;
      this.opening = undefined;
      this.active = port;
      port.addEventListener('midimessage', this.onMessage);
      this.publish('connected', '已连接 ' + portName(port));
    } catch {
      if (generation !== this.generation || this.disposed) return;
      this.opening = undefined;
      this.publish('error', '无法打开 ' + portName(port) + '。请确认设备已连接且端口可用。');
    }
  }

  private release(): MIDIInput | undefined {
    this.generation++;
    const previous = this.active;
    const opened = previous || this.opening;
    this.active = undefined;
    this.opening = undefined;
    previous?.removeEventListener('midimessage', this.onMessage);
    void opened?.close().catch(() => {});
    return previous;
  }

  private remember(port: MIDIInput): void {
    const name = portName(port);
    const siblings = this.ports().filter(item => item.id !== port.id && portName(item) === name);
    this.preferred = { id: port.id, name, siblings: new Set(siblings.map(item => item.id)) };
  }

  private onMessage = (message: MIDIMessageEvent): void => {
    if (message.currentTarget !== this.active || !message.data) return;
    const [status, number, value] = message.data;
    const kind = status & 0xf0;
    const channel = status & 15;
    if (message.data.length === 3 && number <= 127 && value <= 127) {
      if (kind === 0xb0) this.control?.({ type: 'cc', channel, number, value });
      if (kind === 0xe0) this.control?.({ type: 'bend', channel, value: (value << 7) | number });
    }
    const event = parseMidi(message.data);
    if (event) this.onEvent(event, message.timeStamp);
  };
}
