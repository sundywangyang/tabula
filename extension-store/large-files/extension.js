'use strict';

const { opendir, stat } = require('node:fs/promises');
const { join } = require('node:path');

exports.activate = context => {
  const en = context.language === 'en-US';
  const id = context.extensionId + '.panel';
  context.panels.register({ id, title: '大文件排行', icon: '📦' });
  context.commands.registerCommand(id, async ({ panePath } = {}) => {
    if (!panePath) throw Error(en ? 'Open a folder first' : '请先打开一个文件夹');
    const rows = [];
    const dir = await opendir(panePath);
    for await (const item of dir) {
      if (!item.isFile()) continue;
      const info = await stat(join(panePath, item.name)).catch(() => null);
      if (!info) continue;
      rows.push({ name: item.name, value: info.size });
      rows.sort((a, b) => b.value - a.value);
      if (rows.length > 10) rows.pop();
    }
    const result = { [en ? 'Folder' : '所在目录']: panePath };
    rows.forEach(({ name, value }, i) => {
      result[(i + 1) + '. ' + name] = value < 1024 ? value + ' B' : value < 1048576
        ? (value / 1024).toFixed(1) + ' KB' : (value / 1048576).toFixed(2) + ' MB';
    });
    context.pushPanelData(id, rows.length ? result : (en ? 'No files in this folder' : '当前目录中没有可统计的文件'));
  });
};
