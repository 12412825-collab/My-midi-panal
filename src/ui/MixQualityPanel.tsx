import type { MixAnalysis, MixRecommendation } from '../audio';

interface Props {
  analysis: MixAnalysis;
  recommendation: MixRecommendation | null;
  stale: boolean;
  selected: 'before' | 'after';
  onListen: (take: 'before' | 'after') => void;
  onApply: () => void;
}

const value = (db: number | null, unit: string) => db === null ? '低于门限' : db.toFixed(1) + ' ' + unit;

export function MixQualityPanel({ analysis, recommendation, stale, selected, onListen, onApply }: Props) {
  const afterward = recommendation?.after;
  const stats = selected === 'after' && afterward ? afterward : analysis;
  const metrics = [
    ['样本峰值', (item: MixAnalysis) => value(item.peakDbfs, 'dBFS')],
    ['RMS', (item: MixAnalysis) => value(item.rmsDbfs, 'dBFS')],
    ['综合响度估计', (item: MixAnalysis) => value(item.loudnessLufs, 'LUFS-I')],
    ['满量程样本', (item: MixAnalysis) => String(item.clippedSamples)],
  ] as const;
  return <section className="panel studio21-mix" aria-label="混音分析与 A/B">
    <header>
      <div><h2>混音分析与 A/B</h2><p className="studio21-muted">响度使用 K 加权与门限估计。峰值按数字样本测量。</p></div>
      {stale && <span className="studio21-warning">工程已变化，需重新分析</span>}
    </header>
    <div className="studio21-table">
      <table><thead><tr><th>指标</th><th>A · 原混音</th>{afterward && <th>B · 建议混音</th>}</tr></thead>
        <tbody>{metrics.map(([label, show]) => <tr key={label}><th scope="row">{label}</th><td>{show(analysis)}</td>
          {afterward && <td>{show(afterward)}</td>}</tr>)}</tbody>
      </table>
    </div>
    <div className="studio21-actions">
      <button type="button" className="button" disabled={stale} aria-pressed={selected === 'before'}
        onClick={() => onListen('before')}>试听 A · 原混音</button>
      {afterward && <button type="button" className="button" disabled={stale} aria-pressed={selected === 'after'}
        onClick={() => onListen('after')}>试听 B · 建议混音</button>}
      {recommendation && <button type="button" className="button director-primary" disabled={stale || !recommendation.changes.length}
        onClick={onApply}>应用建议混音</button>}
    </div>
    {!!recommendation?.changes.length && <details className="studio21-audio-details">
      <summary>建议的参数变动</summary><ul>{recommendation.changes.map((item, index) => <li key={index}>{item}</li>)}</ul>
    </details>}
    <details className="studio21-audio-details" open>
      <summary>频段冲突提示 · {selected === 'after' && afterward ? 'B' : 'A'}</summary>
      <p className="studio21-muted">扫描开头 {Math.round(stats.frequencyWindowSeconds)} 秒。提示用于定位试听位置。</p>
      <ul>{stats.overlaps.slice(0, 6).map((item, index) => <li key={index}>
        {item.trackNames.join(' / ')} · {item.lowHz}–{item.highHz} Hz · {item.recommendation}
      </li>)}
        {!stats.overlaps.length && <li>扫描范围未发现明显重叠。</li>}
      </ul>
      {!!stats.warnings.length && <ul className="studio21-warning">{stats.warnings.map(item => <li key={item}>{item}</li>)}</ul>}
    </details>
    {!!stats.tracks.length && <details className="studio21-audio-details">
      <summary>轨道抽样电平</summary>
      <div className="studio21-table"><table><thead><tr><th>轨道</th><th>峰值</th><th>RMS</th></tr></thead>
        <tbody>{stats.tracks.map(track => <tr key={track.id}><th scope="row">{track.name}</th>
          <td>{value(track.peakDbfs, 'dBFS')}</td><td>{value(track.rmsDbfs, 'dBFS')}</td></tr>)}</tbody>
      </table></div>
    </details>}
  </section>;
}
