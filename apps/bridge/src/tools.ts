import type { Result } from './types';

export type FileTypeCategory = 'all' | 'image' | 'document' | 'code' | 'archive' | 'audio' | 'video' | 'folder';
export interface ScanRequest { root: string; jobId: string; includeHidden?: boolean; maxDepth?: number }
export interface ContentHit { path: string; name: string; line: number; snippet: string }
export interface ScanResult<T> { items: T[]; warnings: string[]; cancelled: boolean; truncated: boolean }
export interface DuplicateGroup {
  hash: string; size: number; paths: string[];
  versions?: Record<string,string>;
  linked?: string[];
}
export interface CleanupChoice { group: DuplicateGroup; remove: string[] }
export interface ShelfReference {
  path: string; isDirectory: boolean; fileId?: string; birthtime: number;
}
export interface ShelfRow {
  source: ShelfReference;
  state: 'ready' | 'missing' | 'offline' | 'replaced' | 'unsupported' | 'recursive';
  version?: import('./types').SearchVersion;
  destination?: string;
  conflict?: boolean;
}
export interface CompareRequest {
  jobId?: string;
  left: string; right: string;
  exclude: string[]; direction: 'left-to-right' | 'right-to-left';
}
export interface Difference {
  relative: string;
  status: 'left' | 'right' | 'left-newer' | 'right-newer' | 'different' | 'conflict';
  directory: boolean;
  copy: boolean;
  bytes: number;
}
export interface Comparison { version: string; items: Difference[]; equal: number; ignored: number }
export interface SyncRoot { name: string; path: string }
export interface FileActivity { id: string; timestamp: number; operation: string; phase: 'do' | 'undo' | 'redo'; paths: string[]; destinations?: string[] }
export interface LinkInfo { path: string; kind: 'symlink' | 'junction' | 'hardlink' | 'file' | 'directory'; target?: string; links: number; inode: string }
export interface NetworkRequest { protocol: 'smb' | 'nfs'; server: string; share: string; drive?: string; username?: string; password?: string }
export interface NetworkMount { path: string; remote: string; protocol: 'smb' | 'nfs' }
export interface ToolProgress { comparison?: Comparison; jobId: string; scanned: number; matched: number; currentPath: string }
export interface ToolMethods {
  shelfEdit: { input: { add?: ShelfReference[]; remove?: string[] }; output: ShelfReference[] };
  shelfPlan: { input: { sources: ShelfReference[]; destination?: string }; output: ShelfRow[] };
  tagNames: { input: undefined; output: string[] };
  collection: { input: import('./types').SmartCollection; output: ScanResult<import('./types').SearchHit> };
  syncRoots: { input: undefined; output: SyncRoot[] };
  compare: { input: CompareRequest; output: Comparison };
  incrementalCopy: { input: CompareRequest & { version: string; selected?: string[] }; output: number };
  recycleDuplicates: { input: CleanupChoice[]; output: { removed: string[]; failure?: string } };
  contentSearch: { input: ScanRequest & { query: string; caseSensitive?: boolean }; output: ScanResult<ContentHit> };
  duplicates: { input: ScanRequest; output: ScanResult<DuplicateGroup> };
  cancel: { input: { jobId: string }; output: void };
  history: { input: { path?: string; limit?: number }; output: FileActivity[] };
  linkInfo: { input: { path: string }; output: LinkInfo };
  createLink: { input: { target: string; path: string; kind: 'symlink' | 'hardlink' }; output: LinkInfo };
  retargetLink: { input: { path: string; target: string }; output: LinkInfo };
  connect: { input: NetworkRequest; output: NetworkMount };
  mounts: { input: undefined; output: NetworkMount[] };
  disconnect: { input: { path: string }; output: void };
  folderIcon: { input: { path: string; image?: string; reset?: boolean }; output: string | null };
  folderIcons: { input: { paths: string[] }; output: Record<string, string> };
  defaultApplication: { input: { path: string }; output: { opened: boolean; message: string } };
}
export interface FileToolsApi {
  run<K extends keyof ToolMethods>(method: K, input: ToolMethods[K]['input']): Promise<Result<ToolMethods[K]['output']>>;
  onProgress(listener: (progress: ToolProgress) => void): () => void;
}
