import { uiText } from '@tabula/core/locale';
import { TransferJournal, reviewTransfer, type Interrupted } from './transfer-journal';
import { transferSnapshot } from './transfer-guard';
import { randomUUID } from 'node:crypto';
import type { FileTransferJob, MoveOrCopyRequest, Result } from '@tabula/bridge';
import type { FileOperations } from './operations';
import { operationError } from './file-locks';
import { checkCancelled, measureTransfer, type TransferControl } from './transfer-control';

interface JobState extends Interrupted {
  reviewed?: Awaited<ReturnType<typeof reviewTransfer>>;
  verifying?: boolean;
  recovering?: boolean;
  baseline?: string;
  resume?: () => void;
  controller: AbortController;
  resolve: (result: Result<void>) => void;
  result: Promise<Result<void>>;
}

export class TransferJobs {
  private jobs = new Map<string, JobState>();
  private queue: JobState[] = [];
  private running = false;
  private readonly journal?: TransferJournal;
  private quitting = false;
  constructor(private readonly operations: FileOperations, private readonly publish: (info: FileTransferJob) => void,
    private readonly afterSuccess?: (mode: 'copy' | 'move', request: MoveOrCopyRequest) => Promise<void>, directory?: string) {
    if (!directory) return;
    this.journal = new TransferJournal(directory);
    for (const record of this.journal.load()) this.jobs.set(record.info.id, {
      ...record, controller: new AbortController(), resolve: () => {}, result: Promise.resolve({ ok:true, data:undefined }),
    });
  }

  private forget(job: JobState) {
    try { this.journal?.discard(job.info.id); }
    catch (error) { job.info.warning = uiText('清理任务记录失败 · ') + String(error); }
  }

  async verify(id: string): Promise<boolean> {
    const job = this.jobs.get(id);
    if (!job || job.info.status !== 'interrupted' || job.verifying) return false;
    job.verifying = true;
    job.info.verified = false;
    job.reviewed = undefined;
    try {
      const reviewed = await reviewTransfer(job, job.controller.signal);
      if (job.controller.signal.aborted) return false;
      job.reviewed = reviewed;
      job.info.completedItems = job.info.totalItems - reviewed.remaining.sources.length;
      job.info.verified = true;
      job.info.rollback = undefined;
      job.info.error = null;
      if (!reviewed.remaining.sources.length) { job.info.status = 'completed'; this.forget(job); }
      return true;
    } catch (error) { job.info.error = String(error); return false; }
    finally { job.verifying = false; this.emit(job); }
  }

  start(mode: 'copy' | 'move', request: MoveOrCopyRequest, expected?: string, versions: string[] = [], retryOf?: string): { id: string; result: Promise<Result<void>> } {
    const id = randomUUID();
    let resolve!: (result: Result<void>) => void;
    const result = new Promise<Result<void>>((done) => { resolve = done; });
    const job: JobState = { versions, done: {}, baseline: expected, request: structuredClone(request), controller: new AbortController(), resolve, result,
      info: { id, ...(retryOf && { retryOf }), mode, source: request.sources[0], destination: request.destination, status: 'queued', totalItems: request.sources.length, completedItems: 0, totalBytes: null, completedBytes: 0, currentPath: null, bytesPerSecond: null, remainingSeconds: null, error: null, warning: null } };
    this.journal?.save(job);
    this.jobs.set(id, job); this.queue.push(job); this.positions(); void this.pump();
    return { id, result };
  }

  list(): FileTransferJob[] { return [...this.jobs.values()].map((job) => ({ ...job.info })); }
  cancel(id: string): boolean {
    const job = this.jobs.get(id);
    if (job?.info.status === 'interrupted') {
      job.controller.abort();
      this.forget(job);
      job.info.status = 'cancelled';
      job.info.warning = uiText('已取消恢复，保留已完成的文件');
      job.recovering = true;
      this.emit(job);
      return true;
    }
    if (!job || !['queued', 'running', 'pausing', 'paused'].includes(job.info.status)) return false;
    job.controller.abort();
    if (this.queue.includes(job)) {
      this.queue.splice(this.queue.indexOf(job), 1);
      job.info.status = 'cancelled';
      job.info.queuePosition = undefined;
      job.info.rollback = 'none';
      if (!this.quitting) this.forget(job);
      job.resolve({ ok: false, error: { code: 'ABORT_ERR', message: uiText('排队任务已取消') } });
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
    if (!job || job.recovering || job.info.retriedAs || job.info.rollback === 'incomplete') return null;
    const recovering = job.info.status === 'interrupted';
    const reviewed = recovering ? job.reviewed : undefined;
    if (recovering ? (!job.info.verified || !reviewed || job.verifying)
                   : !['failed', 'cancelled'].includes(job.info.status)) return null;

    // start() publishes queue positions synchronously. Lock the predecessor
    // before it can be retried by another window or an update listener.
    job.recovering = true;
    try {
      const next = this.start(job.info.mode, reviewed?.remaining ?? job.request,
        reviewed?.baseline ?? job.baseline, reviewed?.versions ?? job.versions, id);
      job.info.retriedAs = next.id;
      if (recovering) job.info.status = 'resumed';
      job.info.lock = undefined;
      this.forget(job);
      this.emit(job);
      return next.id;
    } catch (error) {
      job.recovering = false;
      throw error;
    }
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

  cancelAll(quitting = false): void {
    this.quitting = quitting;
    for (const job of this.jobs.values()) if (job.info.status !== 'interrupted') this.cancel(job.info.id);
  }
  async waitForIdle(): Promise<void> { await Promise.all([...this.jobs.values()].map((job) => job.result)); }

  private emit(job: JobState): void {
    try { this.publish({ ...job.info }); }
    catch (error) { console.warn(uiText('文件任务状态通知失败'), error); }
  }
  private async pump(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      while (this.queue.length) {
        const job = this.queue.shift()!;
        job.info.queuePosition = undefined;
        this.positions();
        let started = performance.now();
        const failures: NonNullable<FileTransferJob['failures']> = [];
        let began = false;
        const expectedBeforeQueue = job.baseline;
        const checkpoint = async () => {
          if (job.info.status !== 'pausing') return;
          const pausedAt = performance.now();
          const before = await transferSnapshot(job.request, job.controller.signal, failures);
          checkCancelled(job.controller.signal);
          await new Promise<void>(resolve => {
            job.resume = resolve;
            job.info.status = 'paused';
            this.emit(job);
          });
          checkCancelled(job.controller.signal);
          const after = await transferSnapshot(job.request, job.controller.signal, failures);
          if (before !== after) throw new Error(uiText('暂停期间源或目标发生变化，不能继续'));
          checkCancelled(job.controller.signal);
          started += performance.now() - pausedAt;
          job.info.status = 'running';
          this.emit(job);
        };
        // Limit notifications across the whole job, including folder children.
        // This does not throttle counters, journal checkpoints or control transitions.
        let lastUpdate = 0;
        let firstBytes = true;
        const update = (force = false) => {
          const now = performance.now();
          if (!force && now - lastUpdate < 150) return;
          lastUpdate = now;
          const elapsed = (now - started) / 1000;
          job.info.bytesPerSecond = elapsed > 0 && job.info.completedBytes > 0 ? job.info.completedBytes / elapsed : null;
          job.info.remainingSeconds = job.info.status === 'running' && job.info.totalBytes !== null && job.info.bytesPerSecond
            ? Math.max(0, job.info.totalBytes - job.info.completedBytes) / job.info.bytesPerSecond : null;
          this.emit(job);
        };
        let result: Result<void>;
        try {
          checkCancelled(job.controller.signal);
          job.info.status = 'running'; this.emit(job);
          const versions: string[] = [];
          let snapshot: string;
          try { snapshot = await transferSnapshot(job.request, job.controller.signal, failures, true, versions); }
          finally { if (!job.baseline || !this.journal) job.versions = versions; }
          if (job.baseline && snapshot !== job.baseline) throw new Error(uiText('源或目标已变化，请从文件列表重新确认任务'));
          job.baseline = snapshot;
          job.versions = versions;
          this.journal?.save(job);
          await checkpoint();
          job.info.totalBytes = await measureTransfer(job.request.sources, job.controller.signal); update(true);
          const control: TransferControl = {
            signal: job.controller.signal, checkpoint,
            onFile: (path) => { job.info.currentPath = path; update(); },
            onBytes: (count) => {
              job.info.completedBytes += count;
              update(firstBytes);
              firstBytes = false;
            },
            onStage: (source,path,backup) => this.journal?.stage(job,source,path,backup),
            verify: async () => {
              if (expectedBeforeQueue && await transferSnapshot(job.request, job.controller.signal, [], true) !== expectedBeforeQueue)
                throw new Error(uiText('排队期间源或目标已变化，请重新确认'));
            },
            onItem: async source => {
              if (this.journal) await this.journal.commit(job, source);
              job.info.completedItems++;
              // Show the first committed item and the start of the rest of
              // the batch promptly, even for a fast move with no byte events.
              const firstCommit = job.info.completedItems === 1 && job.info.totalItems > 1;
              if (firstCommit) firstBytes = true;
              update(firstCommit);
            },
          };
          await checkpoint();
          began = true;
          result = await this.operations[job.info.mode](job.request, control);
        } catch (error) { result = await operationError(error); }
        if (result.ok) {
          job.info.status = 'completed'; job.info.completedItems = job.info.totalItems;
          if (job.info.totalBytes !== null) job.info.completedBytes = job.info.totalBytes;
          try { await this.afterSuccess?.(job.info.mode, job.request); }
          catch (error) { job.info.warning = uiText`文件已移动，但剪贴板清理失败: ${String(error)}`; }
        } else {
          // Rollback errors must remain visible even when cancellation was requested.
          const rollbackFailed = result.error.message.includes(uiText('回滚未完成'));
          job.info.status = result.error.code === 'ABORT_ERR' && !rollbackFailed ? 'cancelled' : 'failed';
          job.info.rollback = rollbackFailed ? 'incomplete' : began ? 'complete' : 'none';
          if (!failures.length && job.info.status === 'failed') failures.push({
            path: result.error.path ?? job.info.currentPath ?? job.request.sources[0] ?? job.request.destination, message: result.error.message,
          });
          job.info.failures = failures;
          if (!rollbackFailed) { job.info.completedItems = 0; job.info.completedBytes = 0; }
          job.info.error = job.info.status === 'failed' ? result.error.message : null;
        }
        if (result.ok || (job.info.status === 'cancelled' && !this.quitting)) this.forget(job);
        else if (this.journal) {
          if (job.info.rollback !== 'incomplete') { job.done = {}; job.stage = undefined; }
          try { this.journal.save(job); }
          catch (error) { job.info.warning = uiText('保存中断任务失败 · ') + String(error); }
        }
        // Report the live diagnosis without persisting process IDs in the retry journal.
        if (!result.ok && result.error.lock) job.info.lock = result.error.lock;
        job.info.currentPath = null; job.info.remainingSeconds = null; update(true);
        job.resolve(result);
      }
    } finally { this.running = false; }
  }
}
