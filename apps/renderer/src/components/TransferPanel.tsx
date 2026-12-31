import { uiText } from '@tabula/core/locale';
import { useEffect, useState } from 'react';
import { basename } from '../stores/file/paths';
import { ListChecks, X } from 'lucide-react';
import type { FileTransferJob } from '@tabula/bridge';
import { FileLockNotice } from './FileLockNotice';
import './TransferPanel.css';

function formatBytes(bytes: number): string {
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let n = bytes; let unit = 0;
  while (n >= 1024 && unit < units.length - 1) { n /= 1024; unit++; }
  return `${n.toFixed(unit ? 1 : 0)} ${units[unit]}`;
}
const statusText: Record<FileTransferJob['status'], string> = {
  interrupted: uiText('上次中断'), resumed: uiText('未完成项已重新排队'), queued: uiText('排队中'), running: uiText('进行中'), pausing: uiText('正在暂停'), paused: uiText('已暂停'), cancelling: uiText('正在取消并回滚'), completed: uiText('已完成'), cancelled: uiText('已取消'), failed: uiText('失败'),
};

export function TransferPanel() {
  const [jobs, setJobs] = useState<FileTransferJob[]>([]);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!window.tabula.transfers) return;
    let active = true;
    const off = window.tabula.transfers.onUpdate((job) => setJobs((old) => [job, ...old.filter((item) => item.id !== job.id)]));
    void window.tabula.transfers.list().then((initial) => {
      if (active) setJobs((old) => [...old, ...initial.filter((job) => !old.some((item) => item.id === job.id))]);
    }).catch(console.warn);
    return () => { active = false; off(); };
  }, []);
  const byId = new Map(jobs.map(job => [job.id, job]));
  const previous = new Set(jobs.map(job => job.retryOf));
  const current = jobs.filter(job => !job.retriedAs && !previous.has(job.id));
  function history(job: FileTransferJob) {
    const attempts: FileTransferJob[] = [];
    let prior = job.retryOf && byId.get(job.retryOf);
    while (prior && !attempts.includes(prior)) {
      attempts.push(prior);
      prior = prior.retryOf && byId.get(prior.retryOf);
    }
    return attempts;
  }
  const activeCount = current.filter((job) => ['interrupted', 'queued', 'running', 'pausing', 'paused', 'cancelling'].includes(job.status)).length;
  return <>
    <button className="transfer-toggle" type="button" onClick={() => setOpen((value) => !value)} title={uiText("文件任务")} aria-label={uiText("文件任务")}>
      <ListChecks size={13} /> {uiText("文件任务")}{activeCount > 0 ? ` ${activeCount}` : ''}
    </button>
    {open && <section className="transfer-panel" aria-label={uiText("文件任务面板")}>
      <header><strong>{uiText("文件任务")}</strong><button onClick={() => setOpen(false)} aria-label={uiText("关闭文件任务面板")}><X size={15} /></button></header>
      <div className="transfer-list">
        {jobs.length === 0 && <div className="transfer-empty">{uiText("暂无文件任务")}</div>}
        {current.sort((a, b) => {
          const rank = (j: FileTransferJob) => ['running', 'paused', 'pausing', 'cancelling'].includes(j.status) ? 0 : j.queuePosition ?? Infinity;
          return rank(a) - rank(b);
        }).map((job) => {
          const attempts = history(job);
          const from = job.currentPath || job.source || '';
        const percent = job.totalBytes && job.totalBytes > 0 ? Math.min(100, Math.round(job.completedBytes * 100 / job.totalBytes)) : job.status === 'completed' ? 100 : null;
          return <article className="transfer-job" key={job.id}>
            <div className="transfer-job-heading"><strong>{job.mode === 'copy' ? uiText('复制') : uiText('移动')} · {statusText[job.status]}</strong><span>{job.completedItems}/{job.totalItems} {uiText("项")}</span></div>
            <div className="transfer-path" title={from}>{job.queuePosition ? uiText('队列 ') + job.queuePosition + ' · ' : ''}{job.status === 'interrupted' ? from : basename(from) || from}{job.totalItems > 1 && uiText(' 等 ') + job.totalItems + uiText(' 项')}</div>
            {job.destination && <div className="transfer-path" title={job.destination}>{uiText("至")} {job.destination}</div>}
            {(job.status === 'running' || job.status === 'paused') && <><progress max={100} value={percent ?? undefined} /><div className="transfer-meta"><span>{percent === null ? uiText('计算中') : `${percent}%`}</span><span>{job.bytesPerSecond ? `${formatBytes(job.bytesPerSecond)}/s` : uiText('速度计算中')}</span><span>{job.remainingSeconds !== null ? uiText`剩余约 ${Math.ceil(job.remainingSeconds)} 秒` : uiText('剩余时间计算中')}</span></div></>}
            {job.status === 'interrupted' && <div className="transfer-meta" role="status">
              {job.verified ? uiText`核对通过，将跳过 ${job.completedItems} 项，重试 ${job.totalItems - job.completedItems} 项` : uiText('核对源和目标后可重试，取消恢复会保留已完成的文件。')}
            </div>}
            {job.lock && <FileLockNotice lock={job.lock} />}
            {job.error && (!job.lock || !job.failures?.length) && <div className="transfer-error">{job.error}</div>}
            {job.rollback && <div className="transfer-meta">{job.rollback === 'complete' ? uiText('整批已回滚，需重新执行') : job.rollback === 'incomplete' ? uiText('回滚未完成，请检查备份和目标') : uiText('尚未写入，无需回滚')}</div>}
            {!!job.failures?.length && <details><summary>{uiText("失败清单（")}{job.failures.length}）</summary>
              {job.failures.map((f,i) => <div style={{overflowWrap:'anywhere'}} key={i}>{f.path} · {f.message}</div>)}</details>}
            {job.warning && <div className="transfer-error">{job.warning}</div>}
            {!!attempts.length && <details className="transfer-history">
              <summary>{uiText('重试历史')} · {attempts.length}</summary>
              {attempts.map(item => <div key={item.id} style={{overflowWrap:'anywhere'}}>
                <strong>{statusText[item.status]} · {item.completedItems}/{item.totalItems}</strong>
                {item.rollback === 'complete' && <span> · {uiText('已整批回滚')}</span>}
                {item.error && <div>{item.error}</div>}
                {item.failures?.map((failure, i) => <div key={i}>{failure.path} · {failure.message}</div>)}
                {item.warning && <div>{item.warning}</div>}
              </div>)}
            </details>}
            <div className="transfer-actions">
              {job.status === 'interrupted' && <>
                <button onClick={() => void window.tabula.transfers.control(job.id,'verify')}>{uiText("核对源和目标")}</button>
                <button disabled={!job.verified} onClick={() => void window.tabula.transfers.retry(job.id)}>{uiText("跳过已完成，重试剩余项")}</button>
                <button onClick={() => void window.tabula.transfers.cancel(job.id)}>{uiText("取消恢复")}</button>
              </>}
              {job.status === 'running' && <button onClick={() => void window.tabula.transfers.control(job.id,'pause')}>{uiText("暂停")}</button>}
              {job.status === 'paused' && <button onClick={() => void window.tabula.transfers.control(job.id,'resume')}>{uiText("校验并继续")}</button>}
              {job.status === 'queued' && <>
                <button disabled={job.queuePosition === 1} onClick={() => void window.tabula.transfers.control(job.id,'up')}>{uiText("上移")}</button>
                <button disabled={job.queuePosition === jobs.filter(j => j.status === 'queued').length} onClick={() => void window.tabula.transfers.control(job.id,'down')}>{uiText("下移")}</button></>}
              {['queued', 'running', 'pausing', 'paused'].includes(job.status) && <button onClick={() => void window.tabula.transfers.cancel(job.id)}>{uiText("取消并回滚")}</button>}
              {!job.verified && !job.warning && ['failed', 'cancelled'].includes(job.status) && job.rollback !== 'incomplete' && <button onClick={() => void window.tabula.transfers.retry(job.id)}>{uiText("重新执行整批")}</button>}
            </div>
          </article>;
        })}
      </div>
    </section>}
  </>;
}
