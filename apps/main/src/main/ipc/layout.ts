import { uiText } from '@tabula/core/locale';
import { dialog, ipcMain, type BrowserWindow, type WebContents } from 'electron';
import { randomUUID } from 'node:crypto';
import { IpcChannels } from '@tabula/bridge';
import type { ExtensionHost } from '../ext-host/extension-host';

const commands = {
  [IpcChannels.TABS_OPEN]:'tabs.open', [IpcChannels.TABS_CLOSE]:'tabs.close',
  [IpcChannels.TABS_LIST]:'tabs.list', [IpcChannels.TABS_MOVE]:'tabs.move',
  [IpcChannels.TABS_ACTIVATE]:'tabs.activate', [IpcChannels.PANES_FOCUS]:'panes.focus',
  [IpcChannels.PANES_SPLIT]:'panes.split', [IpcChannels.PANES_MERGE]:'panes.merge',
  [IpcChannels.PANES_LAYOUT_GET]:'panes.getLayout', [IpcChannels.PANES_LAYOUT_SET]:'panes.setLayout',
};

export function registerLayout(host:ExtensionHost, current:()=>BrowserWindow|null|undefined) {
  const pending = new Map<string,{sender:WebContents; done:(value:unknown,error?:string)=>void}>();
  ipcMain.on(IpcChannels.LAYOUT_RESPONSE,(event,id,reply)=>{
    const request = pending.get(id);
    if (request && request.sender === event.sender) request.done(reply.value,reply.error);
  });
  function dispatch(sender:WebContents,method:string,args:unknown[]) {
    if (!Object.values(commands).includes(method) || method === 'panes.setLayout')
      throw Error(uiText('UNSUPPORTED · 不支持 ') + method);
    if (sender.isDestroyed()) throw Error(uiText('目标窗口已关闭'));
    return new Promise((resolve,reject)=>{
      const id = randomUUID();
      const timer = setTimeout(()=>done(null,uiText('目标窗口尚未就绪或已关闭')),6000);
      const done = (value:unknown,error?:string)=>{
        pending.delete(id);
        clearTimeout(timer);
        if (error) reject(Error(error)); else resolve(value);
      };
      pending.set(id,{sender,done});
      try { sender.send(IpcChannels.LAYOUT_REQUEST,id,method,args); }
      catch (error) { done(null,String(error)); }
    });
  }
  for (const [channel,method] of Object.entries(commands))
    ipcMain.handle(channel,(event,...args)=>dispatch(event.sender,method,args));

  host.promptLayout = async ext => {
    const window = current();
    if (!window || window.isDestroyed()) throw Error(uiText('没有可用窗口'));
    return dialog.showMessageBox(window,{
      type:'question',buttons:[uiText('拒绝'),uiText('本次允许')],cancelId:0,defaultId:0,
      message:uiText('允许扩展访问标签和窗格？'),
      detail:ext.displayName + ' (' + ext.id + uiText(') 将能读取打开的路径、打开和关闭标签并调整分栏。仅在本次运行期间有效。'),
    }).then(result=>result.response===1);
  };
  host.layoutHandler = async (_ext,method,args,active)=>{
    const window = current();
    if (!window || window.isDestroyed()) throw Error(uiText('没有可用窗口'));
    if (!active()) throw Error(uiText('PERMISSION_DENIED · 未授权访问布局'));
    return dispatch(window.webContents,method,args);
  };
}
