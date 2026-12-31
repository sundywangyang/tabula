'use strict';

const { readdirSync, statSync } = require('node:fs');
const { join } = require('node:path');

const PANEL_ID = 'sample-file-stats.panel';

/**
 * 格式化字节大小为人类可读字符串
 */
function formatBytes(bytes) {
  if (!bytes || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let v = bytes;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(v < 10 ? 1 : 0)} ${units[i]}`;
}

/**
 * 浅层统计一个目录(不递归,深递归可能非常慢)
 * 跳过无法访问的子目录(权限/符号链接环)
 */
function statDirShallow(dirPath, en) {
  const result = {
    path: dirPath,
    fileCount: 0,
    dirCount: 0,
    totalSize: 0,
    largestFile: null,
    fileTypes: Object.create(null),
    error: null,
  };

  let entries;
  try {
    entries = readdirSync(dirPath, { withFileTypes: true });
  } catch (err) {
    result.error = (en ? 'Cannot read folder: ' : '无法读取目录: ') + err.message;
    return result;
  }

  for (const ent of entries) {
    const full = join(dirPath, ent.name);
    try {
      if (ent.isDirectory()) {
        result.dirCount++;
      } else if (ent.isFile()) {
        const st = statSync(full);
        result.fileCount++;
        result.totalSize += st.size;
        if (!result.largestFile || st.size > result.largestFile.size) {
          result.largestFile = { name: ent.name, size: st.size };
        }
        // 简单按扩展名分类
        const dot = ent.name.lastIndexOf('.');
        const ext = dot >= 0 ? ent.name.slice(dot + 1).toLowerCase() : (en ? '(no extension)' : '(无扩展名)');
        result.fileTypes[ext] = (result.fileTypes[ext] || 0) + 1;
      } else if (ent.isSymbolicLink()) {
        // 跳过符号链接,避免环
      }
    } catch {
      // 单个文件/目录无法访问 → 跳过
    }
  }
  return result;
}

exports.activate = context => {
  const en = context.language === 'en-US';
  context.panels.register({ id: PANEL_ID, title: '文件统计', icon: '📊' });
  context.commands.registerCommand(PANEL_ID, ({ panePath } = {}) => {
    if (!panePath) throw Error(en ? 'Open a folder first' : '请先打开一个文件夹');
    const stats = statDirShallow(panePath, en);
    if (stats.error) throw Error(stats.error);
    const largest = stats.largestFile;
    const types = Object.entries(stats.fileTypes).sort((a, b) => b[1] - a[1]);
    context.pushPanelData(PANEL_ID, {
      [en ? 'Folder' : '所在目录']: stats.path,
      [en ? 'Files' : '文件数量']: stats.fileCount,
      [en ? 'Subfolders' : '子文件夹数量']: stats.dirCount,
      [en ? 'File size in this folder' : '本层文件大小']: formatBytes(stats.totalSize),
      [en ? 'Largest file' : '最大文件']: largest ? largest.name + ' · ' + formatBytes(largest.size) : (en ? 'None' : '无'),
      [en ? 'File types' : '文件类型']: types.slice(0, 30).map(([ext, count]) => ext + ' × ' + count).join(en ? ', ' : '，') || (en ? 'None' : '无'),
      [en ? 'Updated' : '统计时间']: new Date().toLocaleString(context.language || 'zh-CN', {hour12: false}),
    });
  });
};
