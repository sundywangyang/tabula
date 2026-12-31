import { uiText } from '@tabula/core/locale';
import type { ConflictItem, ConflictResolution, PendingConflicts } from './types';
import { joinPath, sameFilePath } from './paths';

export const isFilePair = (item: ConflictItem) => !item.isDirectory && !item.sourceIsDirectory && !item.special;

async function available(pc: PendingConflicts, dest: string) {
  return ![...pc.autoResolved, ...pc.resolved].some(op => sameFilePath(op.dest, dest))
    && !await window.tabula.fs.exists(dest);
}

async function uniqueName(pc: PendingConflicts, head: ConflictItem) {
  const dot = head.sourceIsDirectory ? -1 : head.sourceName.lastIndexOf('.');
  const base = dot > 0 ? head.sourceName.slice(0, dot) : head.sourceName;
  const extension = dot > 0 ? head.sourceName.slice(dot) : '';
  for (let i = 2; i <= 10000; i++) {
    const dest = joinPath(head.destDir, base + ' (' + i + ')' + extension);
    if (await available(pc, dest)) return dest;
  }
  throw new Error(uiText('无法生成不重名的副本'));
}

// Resolve against a private copy. No I/O mutation until the entire queue has
// been confirmed. A file rule cannot approve a folder replacement or type change.
export async function decide(pending: PendingConflicts, choice: ConflictResolution, name?: string, applyAll?: boolean) {
  const pc = {
    ...pending, queue: [...pending.queue], resolved: [...pending.resolved],
    autoResolved: [...pending.autoResolved], reviews: [...(pending.reviews ?? [])],
  };
  if (applyAll && isFilePair(pc.queue[0]) && ['overwrite', 'newer', 'skip', 'keepBoth'].includes(choice)) {
    pc.fileRule = choice;
  }
  while (pc.queue.length) {
    const head = pc.queue.shift()!;
    if (choice === 'newer') {
      if (!isFilePair(head) || head.sourceMtime === undefined || head.destMtime === undefined) throw new Error(uiText('无法比较修改时间'));
      choice = head.sourceMtime > head.destMtime ? 'overwrite' : 'skip';
    }
    if (head.preview && (choice === 'merge' || choice === 'overwrite')) {
      pc.reviews.push({ source: head.sourcePath, destination: head.destPath, version: head.preview.version, merge: choice === 'merge' });
    }
    if (choice === 'merge') {
      if (!head.preview) throw new Error(uiText('请先读取合并预览'));
      pc.queue.unshift(...head.preview.conflicts);
      pc.autoResolved.push(...head.preview.additions);
    } else if (choice === 'skip') {
      pc.skipped = true;
    } else if (choice === 'overwrite') {
      pc.resolved.push({ source: head.sourcePath, dest: head.destPath, overwrite: true });
    } else if (choice === 'rename' || choice === 'keepBoth') {
      let dest;
      if (choice === 'rename') {
        const value = name?.trim();
        if (!value || value === '.' || value === '..' || /[\\/\0]/.test(value)) throw new Error(uiText('请输入有效的文件名'));
        dest = joinPath(head.destDir, value);
        if (!await available(pc, dest)) throw new Error(uiText('已存在同名项 ') + value);
      } else dest = await uniqueName(pc, head);
      pc.resolved.push({ source: head.sourcePath, dest, overwrite: false });
    }
    if (!pc.queue.length || !pc.fileRule || !isFilePair(pc.queue[0])) break;
    choice = pc.fileRule;
  }
  return pc;
}
