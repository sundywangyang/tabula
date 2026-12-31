import { uiText } from '@tabula/core/locale';
import type { BreadcrumbSegment } from './types';
import { getCachedPlatform } from '../../platform-cache';

/** Compare paths the same way Windows compares file names and separators. */
export function sameFilePath(a: string, b: string): boolean {
  if (!a || !b) return a === b;
  const isWindows = getCachedPlatform() === 'windows' || /^[a-z]:[\\/]/i.test(a) || /^[a-z]:[\\/]/i.test(b) || a.startsWith('\\\\') || b.startsWith('\\\\');
  const key = (path: string) => {
    const normalized = (isWindows ? path.replace(/[\\/]+/g, '/') : path).replace(/\/+$/g, '') || '/';
    return isWindows ? normalized.toLowerCase() : normalized;
  };
  return key(a) === key(b);
}

export function pathToBreadcrumb(p: string): BreadcrumbSegment[] {
  if (!p) return [];
  const segments: BreadcrumbSegment[] = [];

  const isWindows = /^[a-zA-Z]:[\\/]?/.test(p);
  const isPosixAbs = p.startsWith('/');
  if (p.startsWith('\\\\')) {
    const [host, share, ...rest] = p.split(/[\\/]/).filter(Boolean);
    if (host && share) {
      let acc = '\\\\' + host + '\\' + share;
      segments.push({ name: acc, path: acc + '\\' });
      for (const part of rest) {
        acc += '\\' + part;
        segments.push({ name: part, path: acc });
      }
      return segments;
    }
  }

  if (isWindows) {
    // Windows: C:\Users\foo
    const parts = p.split(/[\\/]/).filter(Boolean);
    const drive = parts.shift()!;
    let acc = drive + '\\';
    segments.push({ name: drive, path: acc });
    for (const part of parts) {
      acc = acc + '\\' + part;
      segments.push({ name: part, path: acc });
    }
    return segments;
  }

  if (isPosixAbs) {
    // POSIX: /Users/fafa
    // 根目录 `/` 作为一个独立段
    if (p === '/') {
      segments.push({ name: '/', path: '/' });
      return segments;
    }
    segments.push({ name: '/', path: '/' });
    const parts = p.slice(1).split('/').filter(Boolean);
    let acc = '';
    for (const part of parts) {
      acc = acc + '/' + part;
      segments.push({ name: part, path: acc });
    }
    return segments;
  }

  // 相对路径(兜底,理论上不该出现)
  const parts = p.split(/[\\/]/).filter(Boolean);
  let acc = '';
  for (const part of parts) {
    acc = acc ? acc + '/' + part : part;
    segments.push({ name: part, path: acc });
  }
  return segments;
}

export function joinPath(parent: string, name: string): string {
  if (!parent) return name;
  const sep = parent.includes('\\') ? '\\' : '/';
  if (parent.endsWith('\\') || parent.endsWith('/')) return parent + name;
  return parent + sep + name;
}

export function parentPath(p: string): string {
  if (!p || /^\\\\[^\\/]+[\\/][^\\/]+[\\/]?$/.test(p)) return '';
  if (/^[a-zA-Z]:[\\/]?$/.test(p)) return '';
  const m = p.match(/^(.*)[\\/]([^\\/]+)[\\/]?$/);
  if (m) {
    const parent = m[1];
    if (!parent && p.startsWith('/')) return '/';
    if (/^[a-zA-Z]:$/.test(parent)) return parent + '\\';
    return parent;
  }
  return '';
}

export function basename(p: string): string {
  if (!p) return '';
  const m = p.match(/[^\\/]+$/);
  return m ? m[0] : '';
}

/** 工具: 在 layout 树里查找 pane 节点 */
export function findPaneInLayout(
  node: import('@tabula/bridge').LayoutNode,
  paneId: string,
): import('@tabula/bridge').LayoutNode | null {
  if (node.type === 'pane') return node.id === paneId ? node : null;
  for (const child of node.children) {
    const result = findPaneInLayout(child, paneId);
    if (result) return result;
  }
  return null;
}

const homeAlias = /^(~|%USERPROFILE%|%HOME%|%TEMP%|%TMP%)(?=[\\/]|$)/i;

/** Resolve against the active directory, never Electron's process working directory. */
export function addressPath(value:string, current:string, special?:{home:string;temp?:string}):string {
  let path=value.trim().replace(/^"(.*)"$/,'$1');
  const alias=homeAlias.exec(path)?.[0];
  if (alias && special) {
    const base=/^%T(?:EM|M)P%$/i.test(alias) ? special.temp : special.home;
    if (!base) throw Error(uiText('无法获取该目录'));
    path=base+path.slice(alias.length);
  }
  if (/^[a-z]:$/i.test(path)) return path+'\\';
  if (!/^(?:[a-z]:[\\/]|[\\/])/i.test(path)) {
    if (!current || /^(tabula|trash):/.test(current)) throw Error(uiText('请输入完整路径'));
    path=joinPath(current,path);
  }
  if (/^[a-z]:[\\/]/i.test(path) || path.startsWith('\\\\')) path=path.replace(/\//g,'\\');
  const lastSlash=/[\\/]$/.test(path);
  const parts=pathToBreadcrumb(path);
  if (!parts.length || !/(^|[\\/])\.{1,2}([\\/]|$)/.test(path)) return path;
  let result=parts[0].path;
  for (const part of parts.slice(1)) {
    if (part.name==='..') result=parentPath(result) || result;
    else if (part.name!=='.') result=joinPath(result,part.name);
  }
  if (/^\\\\[^\\/]+[\\/][^\\/]+$/.test(result)) return result+'\\';
  return lastSlash ? joinPath(result,'') : result;
}

export function needsSpecialPath(value:string) {
  return homeAlias.test(value.trim().replace(/^"/,''));
}
