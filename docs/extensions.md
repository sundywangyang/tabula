# 给 Tabula 添加一个扩展

下例在侧栏添加一个路径面板和一个视图，提供快捷键、设置、主题和 `.tabnote` 预览。在空文件夹中创建以下两个文件，直接把两个文件压缩为 ZIP。在「设置 → 扩展 → 从 ZIP 安装」选中它，确认来源并启用。

扩展在单独的 Node.js 进程中运行，可以读写文件和访问网络。只安装可信代码。这个示例不需要读取标签或窗格布局。

## package.json

```json
{
  "name": "folder-demo",
  "displayName": "目录示例",
  "version": "1.0.0",
  "main": "index.js",
  "activationEvents": ["onFileSystem:file", "onCommand:folder-demo.show"],
  "contributes": {
    "commands": [{ "command": "folder-demo.show", "title": "显示当前目录" }],
    "keybindings": [{ "command": "folder-demo.show", "key": "Ctrl+Alt+F9" }],
    "configuration": {
      "properties": {
        "showCount": { "type": "boolean", "title": "显示变更次数", "default": true }
      }
    },
    "themes": [{
      "id": "violet", "label": "紫罗兰", "type": "dark",
      "colors": { "accent": "#8055fc", "bg-base": "#211e2b" }
    }]
  }
}
```

## index.js

```js
const api = require('@tabula/ext-api')

exports.activate = context => {
  const panel = 'folder-demo.panel'
  let changes = 0
  api.workspace.onDidChangeFileSystem(event => {
    if (event.type === 'change') changes++
  })
  const describe = ({ panePath } = {}) => {
    const result = { '目录': panePath || '请先打开目录' }
    if (api.configuration.get('showCount')) result['变更次数'] = changes
    return result
  }
  api.panels.register({ id: panel, title: '目录信息', location: 'right' })
  const show = args => context.pushPanelData(panel, describe(args))
  api.commands.registerCommand(panel, show)
  api.commands.registerCommand('folder-demo.show', show)
  api.views.register({ id: 'folder-demo.view', name: '目录详情' }, describe)
  api.previewers.register({
    id: 'folder-demo.note', extension: '.tabnote', priority: 10
  }, ({ path }) => api.workspace.readFile(path))
}
```

## 在应用中检查

1. 进入一个文件夹，在侧栏展开「扩展」。点击「目录信息」看右侧面板，点击「目录详情」看视图。面板通过同名命令刷新，位置可选 `left`、`right` 或 `bottom`。
2. 在命令面板搜索「显示当前目录」，或按 `Ctrl+Alt+F9`。内置命令优先，遇到快捷键冲突可在「设置 → 快捷键」调整。
3. 在文件夹中新建一个小的 UTF-8 文本文件，命名为 `demo.tabnote`。选中后按空格显示内容。预览器按扩展名、MIME 类型和协议匹配，匹配多个时优先用数值较大的 `priority`。示例按全文读取，仅用小文件测试。
4. 在「设置 → 扩展 → 权限与详情」关闭「显示变更次数」，再次执行命令确认结果改变。配置支持布尔开关、文本、数值范围和枚举。可用 `configuration.onDidChange` 接收修改的键名。
5. 在「设置 → 外观」选择「紫罗兰」。停用扩展后检查主题还原、快捷键解绑及侧栏入口消失。单独调用注册结果的 `dispose()` 可移除相应入口。

`onFileSystem:file` 在打开本地目录或被监听目录发生变化时激活。通知按目录合并，次数表示收到的变更通知数。需要启动时加载可声明 `onStartup`。支持 `activate(context)` 与上例的 CommonJS 导入方式，应用提供运行时，无需在 ZIP 中包含依赖包。接口类型见 [ExtensionContext](../packages/ext-api/src/index.ts)。
