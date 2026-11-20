import type { AccompanimentStyle, Track } from './model';

type Mix = Pick<Track, 'instrument' | 'volume' | 'pan' | 'reverb'>;

export const soundPresets: Readonly<Record<AccompanimentStyle, { name: string; mix: Mix }>> = {
  chill: { name: 'Lo-fi 暖电钢琴', mix: { instrument: 'electric', volume: .74, pan: -.06, reverb: .28 } },
  funk: { name: 'Funk 清脆电钢琴', mix: { instrument: 'electric', volume: .83, pan: .04, reverb: .07 } },
  pop: { name: 'Pop 开阔三角钢琴', mix: { instrument: 'grand', volume: .80, pan: 0, reverb: .21 } },
};
