'use strict';

const { opendir } = require('node:fs/promises');
const { join } = require('node:path');

exports.activate = context => {
  const en = context.language === 'en-US';
  const id = 'empty-folders.panel';
  context.panels.register({ id, title: '空文件夹', icon: '📂' });
  context.commands.registerCommand(id, async ({ panePath } = {}) => {
    if (!panePath) throw Error(en ? 'Open a folder first' : '请先打开一个文件夹');
    const dir = await opendir(panePath);
    const folders = [];
    let skipped = 0;
    for await (const item of dir) {
      if (!item.isDirectory() || item.isSymbolicLink()) continue;
      try {
        const child = await opendir(join(panePath, item.name));
        try { if (!await child.read()) folders.push(item.name); }
        finally { await child.close(); }
      } catch { skipped++; }
    }
    context.pushPanelData(id, {
      [en ? 'Folder' : '所在目录']: panePath, [en ? 'Empty folders' : '空文件夹数']: folders.length, [en ? 'Unreadable' : '无法读取']: skipped,
      [folders.length > 100 ? (en ? 'First 100 folders' : '前 100 个文件夹') : (en ? 'Names' : '文件夹名称')]: folders.slice(0, 100).join('\n') || (en ? 'None' : '无'),
    });
  });
};
