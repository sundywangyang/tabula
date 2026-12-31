import { uiText } from '@tabula/core/locale';
import { getAllTags } from '../store/tags-store';
import { collectionFiles } from './collections';
import { editShelf, planShelf } from './file-shelf';
import { getConfig, setConfig } from '../store/config';
import { findSyncRoots } from './sync-roots';
import { compareFolders, incrementalCopy } from './folder-compare';
import { recycleDuplicates } from './duplicate-cleanup';
import type { FileOperations } from '../fs/operations';
import { FileScanner } from './scanner';
import { NetworkService } from './network';
import { createLink, linkInfo, retargetLink } from './links';
import { folderIcons, setFolderIcon } from './folder-icons';
import { openDefaultApplicationSettings } from './default-application';
import { listActivity, recordActivity } from '../store/activity-store';
import type { Result, ToolMethods, ToolProgress } from '@tabula/bridge';
import { mapError } from '../fs/result';

type ToolHandlers = {
  [K in keyof ToolMethods]: (
    input: ToolMethods[K]['input'], report?: (progress: ToolProgress) => void,
  ) => ToolMethods[K]['output'] | Promise<ToolMethods[K]['output']>;
};

/** Dispatch tools through their bridge contract, retaining one error boundary. */
export class FileToolsService {
  readonly scanner: FileScanner;
  readonly network = new NetworkService();
  private readonly handlers: ToolHandlers;

  constructor(progress: (p: ToolProgress) => void, operations?: FileOperations, trash?: (path: string) => Promise<void>) {
    this.scanner = new FileScanner(progress);
    this.handlers = {
      shelfEdit: change => {
        const next = editShelf(getConfig('fileShelf') ?? [], change);
        setConfig('fileShelf', next);
        return next;
      },
      shelfPlan: req => planShelf(req.sources, req.destination),
      syncRoots: () => findSyncRoots(),
      tagNames: () => [...new Set(Object.values(getAllTags()).flat())].sort(),
      collection: rule => collectionFiles(rule, rule.kind === 'tag' ? getAllTags() : {}),
      compare: (req, report) => compareFolders(req, req.jobId && report ? comparison => {
        report({ jobId: req.jobId!, currentPath: req.left, scanned: comparison.items.length + comparison.equal,
          matched: comparison.items.length, comparison });
      } : undefined),
      incrementalCopy: req => {
        if (!operations) throw Error(uiText('复制服务不可用'));
        return incrementalCopy(req, operations);
      },
      recycleDuplicates: choices => {
        if (!operations || !trash) throw Error(uiText('回收站不可用'));
        return operations.history.enqueue(async () => {
          const result = await recycleDuplicates(choices, trash);
          if (result.removed.length) recordActivity({ operation: uiText('重复文件移到回收站'), phase: 'do', paths: result.removed });
          return result;
        });
      },
      contentSearch: request => this.scanner.search(request),
      duplicates: request => this.scanner.duplicates(request),
      cancel: request => this.scanner.cancel(request.jobId),
      history: request => listActivity(request?.path, request?.limit),
      linkInfo: request => linkInfo(request.path),
      createLink: async request => {
        const output = await createLink(request.target, request.path, request.kind);
        recordActivity({
          operation: request.kind === 'hardlink' ? uiText('创建硬链接') : uiText('创建符号链接'),
          phase: 'do', paths: [request.target], destinations: [request.path],
        });
        return output;
      },
      retargetLink: async request => {
        const output = await retargetLink(request.path, request.target);
        recordActivity({
          operation: uiText('修改链接目标'),
          phase: 'do', paths: [request.path], destinations: [request.target],
        });
        return output;
      },
      connect: request => this.network.connect(request),
      mounts: () => this.network.list(),
      disconnect: request => this.network.disconnect(request.path),
      folderIcon: request => setFolderIcon(request.path, request.image, request.reset),
      folderIcons: request => folderIcons(request.paths),
      defaultApplication: request => openDefaultApplicationSettings(request.path),
    };
  }

  async run<K extends keyof ToolMethods>(
    method: K, input: ToolMethods[K]['input'], report?: (progress: ToolProgress) => void,
  ): Promise<Result<ToolMethods[K]['output']>> {
    try {
      if (typeof method !== 'string' || !Object.prototype.hasOwnProperty.call(this.handlers, method)) throw new Error(uiText('未知文件工具'));
      const output = await this.handlers[method](input, report);
      return { ok: true, data: output };
    } catch (error) {
      return mapError(error);
    }
  }
}
