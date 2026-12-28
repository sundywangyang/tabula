import { transferSnapshot } from './transfer-guard';
import { randomUUID } from 'node:crypto';
import type { FileTransferJob, MoveOrCopyRequest, Result } from '@tabula/bridge';
import type { FileOperations } from './operations';
import { checkCancelled, measureTransfer, type TransferControl } from './transfer-control';

interface JobState {
  baseline?: string;
  resume?: () => void;
  info: FileTransferJob;
  request: MoveOrCopyRequest;
  controller: AbortController;
  resolve: (result: Result<void>) => void;
  result: Promise<Result<void>>;
}

export class TransferJobs {
  private jobs = new Map<string, JobState>();
  private queue: JobState[] = [];
  private running = false;
  constructor(private readonly operations: FileOperations, private readonly publish: (info: FileTransferJob) => void,
    private readonly afterSuccess?: (mode: 'copy' | 'move', request: MoveOrCopyRequest) => Promise<void>) {}

  start(mode: 'copy' | 'move', request: MoveOrCopyRequest, expected?: string): { id: string; result: Promise<Result<void>> } {
    const id = randomUUID();
    let resolve!: (result: Result<void>) => void;
    const result = new Promise<Result<void>>((done) => { resolve = done; });
    const job: JobState = { baseline: expected, request: structuredClone(request), controller: new AbortController(), resolve, result,
      info: { id, mode, source: request.sources[0], destination: request.destination, status: 'queued', totalItems: request.sources.length, completedItems: 0, totalBytes: null, completedBytes: 0, currentPath: null, bytesPerSecond: null, remainingSeconds: null, error: null, warning: null } };
    this.jobs.set(id, job); this.queue.push(job); this.positions(); void this.pump();
    return { id, result };
  }

  list(): FileTransferJob[] { return [...this.jobs.values()].map((job) => ({ ...job.info })); }
  cancel(id: string): boolean {
    const job = this.jobs.get(id);
    if (!job || !['queued', 'running', 'pausing', 'paused'].includes(job.info.status)) return false;
    job.controller.abort();
    if (this.queue.includes(job)) {
      this.queue.splice(this.queue.indexOf(job), 1);
      job.info.status = 'cancelled';
      job.info.queuePosition = undefined;
      job.info.rollback = 'none';
      job.resolve({ ok: false, error: { code: 'ABORT_ERR', message: '排队任务已取消' } });
      this.positions();
    } else {
      job.info.status = 'cancelling';
      job.resume?.();
    }
    this.emit(job);
    return true;
  }
  retry(id: string): string | null {
    const job = this.jobs.get(id);
    return job && ['failed', 'cancelled'].includes(job.info.status) && job.info.rollback !== 'incomplete'
      ? this.start(job.info.mode, job.request, job.baseline).id : null;
  }
  control(id: string, action: 'pause' | 'resume' | 'up' | 'down'): boolean {
    const job = this.jobs.get(id);
    if (!job) return false;
    const position = this.queue.indexOf(job);
    if (action === 'up' || action === 'down') {
      const other = position + (action === 'up' ? -1 : 1);
      if (position < 0 || !this.queue[other]) return false;
      [this.queue[position], this.queue[other]] = [this.queue[other], job];
      this.positions();
      return true;
    }
    if (action === 'pause' && job.info.status === 'running') {
      job.info.status = 'pausing';
      this.emit(job);
      return true;
    }
    if (action === 'resume' && job.info.status === 'paused' && job.resume) {
      const resume = job.resume;
      job.resume = undefined;
      resume();
      return true;
    }
    return false;
  }

  private positions() {
    this.queue.forEach((job, i) => {
      if (job.info.queuePosition !== i + 1) { job.info.queuePosition = i + 1; this.emit(job); }
    });
  }

  cancelAll(): void { for (const job of this.jobs.values()) this.cancel(job.info.id); }
  async waitForIdle(): Promise<void> { await Promise.all([...this.jobs.values()].map((job) => job.result)); }

  private emit(job: JobState): void {
    try { this.publish({ ...job.info }); }
    catch (error) { console.warn('文件任务状态通知失败', error); }
  }
  private async pump(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      while (this.queue.length) {
        const job = this.queue.shift()!;
        job.info.queuePosition = undefined;
        this.positions();
        let started = Date.now();
        const failures: NonNullable<FileTransferJob['failures']> = [];
        let began = false;
        const checkpoint = async () => {
          if (job.info.status !== 'pausing') return;
          const pausedAt = Date.now();
          const before = await transferSnapshot(job.request, job.controller.signal, failures);
          checkCancelled(job.controller.signal);
          await new Promise<void>(resolve => {
            job.resume = resolve;
            job.info.status = 'paused';
            this.emit(job);
          });
          checkCancelled(job.controller.signal);
          const after = await transferSnapshot(job.request, job.controller.signal, failures);
          if (before !== after) throw new Error('暂停期间源或目标发生变化，不能继续');
          checkCancelled(job.controller.signal);
          started += Date.now() - pausedAt;
          job.info.status = 'running';
          this.emit(job);
        };
        let lastUpdate = 0;
        const update = (force = false) => {
          const now = Date.now();
          const elapsed = (now - started) / 1000;
          job.info.bytesPerSecond = elapsed > 0 && job.info.completedBytes > 0 ? job.info.completedBytes / elapsed : null;
          job.info.remainingSeconds = job.info.totalBytes !== null && job.info.bytesPerSecond ? Math.max(0, job.info.totalBytes - job.info.completedBytes) / job.info.bytesPerSecond : null;
          if (force || now - lastUpdate >= 150) { lastUpdate = now; this.emit(job); }
        };
        let result: Result<void>;
        try {
          checkCancelled(job.controller.signal);
          job.info.status = 'running'; this.emit(job);
          const snapshot = await transferSnapshot(job.request, job.controller.signal, failures, true);
          if (job.baseline && snapshot !== job.baseline) throw new Error('源或目标已变化，请从文件列表重新确认任务');
          job.baseline = snapshot;
          await checkpoint();
          job.info.totalBytes = await measureTransfer(job.request.sources, job.controller.signal); update(true);
          const control: TransferControl = {
            signal: job.controller.signal, checkpoint,
            onFile: (path) => { job.info.currentPath = path; update(true); lastUpdate = 0; },
            onBytes: (count) => { job.info.completedBytes += count; update(); },
            onItem: () => { job.info.completedItems++; update(true); },
          };
          await checkpoint();
          began = true;
          result = await this.operations[job.info.mode](job.request, control);
        } catch (error) {
          result = { ok: false, error: { code: (error as NodeJS.ErrnoException).code === 'ABORT_ERR' ? 'ABORT_ERR' : 'UNKNOWN', message: String(error) } };
        }
        if (result.ok) {
          job.info.status = 'completed'; job.info.completedItems = job.info.totalItems;
          if (job.info.totalBytes !== null) job.info.completedBytes = job.info.totalBytes;
          update(true);
          try { await this.afterSuccess?.(job.info.mode, job.request); }
          catch (error) { job.info.warning = `文件已移动，但剪贴板清理失败: ${String(error)}`; }
        } else {
          // Rollback errors must remain visible even when cancellation was requested.
          const rollbackFailed = result.error.message.includes('回滚未完成');
          job.info.status = result.error.code === 'ABORT_ERR' && !rollbackFailed ? 'cancelled' : 'failed';
          job.info.rollback = rollbackFailed ? 'incomplete' : began ? 'complete' : 'none';
          if (!failures.length && job.info.status === 'failed') failures.push({
            path: job.info.currentPath ?? job.request.sources[0] ?? job.request.destination, message: result.error.message,
          });
          job.info.failures = failures;
          if (!rollbackFailed) { job.info.completedItems = 0; job.info.completedBytes = 0; }
          job.info.error = job.info.status === 'failed' ? result.error.message : null;
        }
        job.info.currentPath = null; job.info.remainingSeconds = null; update(true);
        job.resolve(result);
      }
    } finally { this.running = false; }
  }
}
