import { projectEnd, tickToSeconds, type Project } from "../project/model";
import { AudioGraph } from "./mix";
import { compileSegment } from "./playback";
import { loadPiano } from "./voices";

export const WAV_MAX_SECONDS = 480;
const sampleRate = 44100;
const channels = 2;

export function encodeWav(buffer: Pick<AudioBuffer, "sampleRate" | "length" | "numberOfChannels" | "getChannelData">): Uint8Array<ArrayBuffer> {
  const frameBytes = buffer.numberOfChannels * 2;
  const dataBytes = buffer.length * frameBytes;
  const bytes = new Uint8Array(new ArrayBuffer(44 + dataBytes));
  const view = new DataView(bytes.buffer);
  bytes.set([82, 73, 70, 70], 0); // RIFF
  view.setUint32(4, 36 + dataBytes, true);
  bytes.set([87, 65, 86, 69, 102, 109, 116, 32], 8); // WAVEfmt
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, buffer.numberOfChannels, true);
  view.setUint32(24, buffer.sampleRate, true);
  view.setUint32(28, buffer.sampleRate * frameBytes, true);
  view.setUint16(32, frameBytes, true);
  view.setUint16(34, 16, true);
  bytes.set([100, 97, 116, 97], 36); // data
  view.setUint32(40, dataBytes, true);
  const samples = Array.from({ length: buffer.numberOfChannels }, (_, index) => buffer.getChannelData(index));
  let offset = 44;
  for (let frame = 0; frame < buffer.length; frame++) {
    for (const channel of samples) {
      const sample = Math.max(-1, Math.min(1, channel[frame]));
      view.setInt16(offset, Math.round(sample * (sample < 0 ? 32768 : 32767)), true);
      offset += 2;
    }
  }
  return bytes;
}

export async function exportWav(project: Project): Promise<Uint8Array<ArrayBuffer>> {
  const end = projectEnd(project);
  const scale = tickToSeconds(1, project.bpm);
  const duration = end * scale + 1.65;
  if (duration > WAV_MAX_SECONDS) throw new Error("一次最多离线渲染约 8 分钟，含尾音。请缩短工程再导出 WAV。");
  const context = new OfflineAudioContext(channels, Math.ceil(duration * sampleRate), sampleRate);
  const graph = new AudioGraph(context, false);
  graph.sync(project);
  const needsPiano = project.tracks.some(track => track.instrument === "grand" && track.notes.length);
  const samples = needsPiano ? await loadPiano(context) : new Map<number, AudioBuffer>();
  for (const event of compileSegment(project, 0, end, false)) {
    if (event.kind !== "note") continue;
    graph.play(event.trackId, event.pitch, event.velocity, event.tick * scale, samples)
      ?.release((event.tick + event.duration) * scale);
  }
  return encodeWav(await context.startRendering());
}
