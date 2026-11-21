import { useEffect, useMemo, useState } from 'react';
import type { Project } from '../project/model';
import { diffRevisions } from '../project/revision-diff';
import { getProjectHistory, type ProjectRevision, type ProjectSnapshot } from '../project/storage';

interface Props {
  project: Project;
  known: number;
  incoming: ProjectSnapshot | null;
  unsaved: boolean;
  blocked: boolean;
  open: boolean;
  onOpen: (open: boolean) => void;
  onAccept: () => void;
  onCopy: () => void;
  onPreview: () => void;
  onRestore: (revision: number) => void;
}

const date = new Intl.DateTimeFormat(undefined, { dateStyle: 'short', timeStyle: 'short' });
const operationNames = { save: '保存', migration: '迁移', apply: 'Codex 提交', restore: '恢复', undo: '撤销' };

export function RevisionReview(props: Props) {
  const { project, known, incoming, unsaved, blocked, open, onOpen, onAccept, onCopy, onPreview, onRestore } = props;
  const [rows, setRows] = useState<ProjectRevision[]>([]);
  const [error, setError] = useState('');
  const [restore, setRestore] = useState<number | null>(null);
  const changes = useMemo(() => incoming ? diffRevisions(project, incoming.project) : [], [incoming, project]);
  useEffect(() => {
    if (!open || !known) return;
    let fresh = true;
    setError('');
    void getProjectHistory(project.id).then(data => {
      if (fresh) setRows([...data].sort((a, b) => b.revision - a.revision).slice(0, 12));
    }).catch(problem => {
      if (fresh) setError(problem instanceof Error ? problem.message : String(problem));
    });
    return () => { fresh = false; };
  }, [open, project.id, known, incoming?.revision]);

  return <div className="revision-control">
    <button type="button" className={'button ' + (incoming ? 'revision-alert' : '')} aria-label="磁盘修订"
      aria-expanded={open} onClick={() => { setRestore(null); onOpen(!open); }}>
      {incoming ? '修订 ' + incoming.revision + ' 待评审' : known ? '修订 ' + known : '磁盘修订'}
    </button>
    {open && <section className="studio21-popover" role="dialog" aria-modal="false" aria-label="磁盘修订与差异">
      <header><h2>磁盘修订</h2><button type="button" className="button" onClick={() => onOpen(false)}>关闭</button></header>
      <p className="studio21-muted">{project.name} · 当前基准 {known || '未保存'}</p>
      {incoming && <section className="studio21-card">
        <h3>新修订 {incoming.revision} · {operationNames[incoming.operation]}</h3>
        {unsaved && <p className="studio21-warning">有未保存的编辑。可把当前稿存为副本，再接受磁盘版。</p>}
        <ul className="revision-changes" aria-label="版本差异">
          {changes.length ? changes.map((change, index) => <li key={index}><strong>{change.label}</strong><span>{change.detail}</span></li>)
            : <li>没有可显示的音乐或混音差异。</li>}
        </ul>
        <div className="studio21-actions">
          <button type="button" className="button" disabled={blocked} onClick={onPreview}>试听新修订</button>
          <button type="button" className="button" disabled={blocked || unsaved} onClick={onAccept}>接受磁盘修订</button>
          <button type="button" className="button" disabled={blocked} onClick={onCopy}>保留我的版本为副本</button>
        </div>
      </section>}
      {error && <p className="studio21-warning" role="status">{error}</p>}
      <section>
        <h3>历史记录</h3>
        {!rows.length && <p className="studio21-muted">还没有磁盘记录。</p>}
        <ul className="revision-changes">
          {rows.map(row => <li key={row.revision}>
            <span>修订 {row.revision} · {operationNames[row.operation]} · {date.format(row.createdAt)}</span>
            {row.revision !== known && <button type="button" className="button small"
              aria-label={'选择恢复修订 ' + row.revision} disabled={blocked || unsaved || Boolean(incoming)}
              onClick={() => setRestore(row.revision)}>选择恢复</button>}
          </li>)}
        </ul>
        {restore !== null && <button type="button" className="button" disabled={blocked || unsaved || Boolean(incoming)}
          onClick={() => { onRestore(restore); setRestore(null); }}>恢复修订 {restore} 为新版本</button>}
      </section>
    </section>}
  </div>;
}
