'use strict';

exports.activate = context => {
  const en = context.language === 'en-US';
  const id = 'tab-overview.panel';
  context.panels.register({ id, title: '标签概览', icon: '🗂' });
  context.commands.registerCommand(id, async () => {
    const tabs = await context.tabs.list();
    const counts = new Map();
    for (const tab of tabs) {
      if (tab.path) counts.set(tab.path, (counts.get(tab.path) || 0) + 1);
    }
    const duplicates = [...counts].filter(([, count]) => count > 1);
    const result = { [en ? 'Open tabs' : '打开的标签']: tabs.length, [en ? 'Repeated paths' : '重复路径']: duplicates.length };
    for (const [i, tab] of tabs.slice(0, 100).entries()) {
      const n = counts.get(tab.path) || 0;
      result[(i + 1) + '. ' + tab.title] = (n > 1 ? '×' + n + '  ' : '') + (tab.path || (en ? 'No path' : '无路径'));
    }
    if (tabs.length > 100) result[en ? 'Other tabs' : '其余标签'] = tabs.length - 100;
    context.pushPanelData(id, result);
  });
};
