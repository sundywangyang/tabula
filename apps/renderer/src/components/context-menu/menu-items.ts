import { uiText } from '@tabula/core/locale';
import type { ArchiveApplication, FsEntry } from '@tabula/bridge';
import { createElement } from 'react';
import {
  Archive, ArrowRightLeft, Inbox, Calculator, ChartNoAxesCombined, ClipboardPaste,
  Copy, ExternalLink, FilePenLine, Files, FileText, Folder, FolderOpen,
  Hash, Info, Link2, LockKeyhole, LockKeyholeOpen, PackageOpen, PanelsTopLeft,
  Pencil, RefreshCw, Scissors, Send, Star, Tags, Trash2, Shredder, X, Zap, type LucideIcon,
} from 'lucide-react';
import type { MenuItem } from './types';
import { requestMenuDelete } from '../../stores/file/deletion';
import { useKeymapStore } from '../../stores/keymap-store';
import { shortcutLabel } from '../../shortcut-label';
import { getCachedPlatform } from '../../platform-cache';
import { createShortcuts } from '../../stores/file/shortcuts';
import { requestGroupFolder } from '../../stores/file/group-folder';
import { useFileStore, makeFolderTab } from '../../stores/file-store';
import { addToShelf, useShelf } from '../../stores/file/shelf';
import { sendAcross } from '../AcrossPanes';
import { togglePin } from '../../features/library/library';
import { useFavoritesStore } from '../../stores/favorites-store';
import { useLayoutStore } from '../../stores/layout-store';
import { isReadOnly } from '../../utils/permissions';
import { getCachedReadonly, resolveLockMenuLabel, setCachedReadonly } from '../readonly-cache';
import { getCachedTags, addTagForPath, removeTagForPath } from './tags';
import { hideGlobalMenu } from './state';
import { isArchiveFile, type useExtractCommands } from './use-archive-applications';

function menuIcon(Icon: LucideIcon) {
  return createElement(Icon, { size: 15, strokeWidth: 1.75, 'aria-hidden': true });
}

/** G008: 5 个颜色预设 (红/橙/黄/绿/蓝) — 每个加一个带 emoji 的彩色标签 */
const TAG_COLOR_PRESETS: ReadonlyArray<{ color: string; emoji: string; label: string; tag: string; }> = [
  { color: 'red', emoji: '🔴', label: uiText('红色'), tag: uiText('🔴红色') },
  { color: 'orange', emoji: '🟠', label: uiText('橙色'), tag: uiText('🟠橙色') },
  { color: 'yellow', emoji: '🟡', label: uiText('黄色'), tag: uiText('🟡黄色') },
  { color: 'green', emoji: '🟢', label: uiText('绿色'), tag: uiText('🟢绿色') },
  { color: 'blue', emoji: '🔵', label: uiText('蓝色'), tag: uiText('🔵蓝色') },
];

/** buildMenuItems 提到组件外面:纯函数 + 闭包传参,避免 hooks 顺序问题 */
export function buildMenuItems(args: {
  paneId: string;
  targetEntry: FsEntry | null;
  isEmptySpace: boolean;
  selectedPaths: Set<string>;
  currentPath: string;
  clipboard: ReturnType<typeof useFileStore.getState>['clipboard'];
  actions: ReturnType<typeof useFileStore.getState>;
  archiveApplications?: ArchiveApplication[];
  archiveApplicationsLoading?: boolean;
  archiveApplicationsError?: boolean;
  extractCommands?: ReturnType<typeof useExtractCommands>;
}): MenuItem[] {
  const { paneId, targetEntry, isEmptySpace, selectedPaths, currentPath, clipboard, actions, archiveApplications, archiveApplicationsLoading, archiveApplicationsError } = args;
  const items: MenuItem[] = [];
  const { bindings }=useKeymapStore.getState();
  const keyFor=(...commands:string[])=>commands.map(id=>shortcutLabel(bindings.get(id),getCachedPlatform())).filter(Boolean).join(' / ') || undefined;

  if (isEmptySpace) {
    const hasClipboard = getCachedPlatform()==='macos' || !!clipboard?.paths.length;
    items.push({
      label: uiText('粘贴'),
      icon: menuIcon(ClipboardPaste),
      shortcut: keyFor('file.paste'),
      disabled: !hasClipboard,
      action: () => { void actions.pasteToPane(paneId); hideGlobalMenu(); },
    });
    if (hasClipboard && (getCachedPlatform()==='macos' || clipboard?.mode==='copy')) items.push({
      label: uiText('移到这里'), icon: menuIcon(ClipboardPaste), shortcut:keyFor('file.paste-move'),
      action: () => { void actions.pasteToPane(paneId,true); hideGlobalMenu(); },
    });
    items.push({ label: '', divider: true });
    items.push({
      label: uiText('新建文件夹'),
      icon: menuIcon(Folder),
      shortcut: keyFor('file.new-folder','file.new-folder-quick'),
      action: () => {
        window.dispatchEvent(new CustomEvent('tabula:new-folder', { detail: { paneId } }));
        hideGlobalMenu();
      },
    });
    items.push({
      label: uiText('新建文件'),
      icon: menuIcon(FileText),
      action: () => {
        window.dispatchEvent(new CustomEvent('tabula:new-file', { detail: { paneId } }));
        hideGlobalMenu();
      },
    });
    items.push({ label: '', divider: true });
    items.push({
      label: uiText('刷新'),
      icon: menuIcon(RefreshCw),
      shortcut: keyFor('file.refresh'),
      action: () => { actions.requestRefresh(paneId); hideGlobalMenu(); },
    });
    items.push({
      label: uiText('暂存区'), icon: menuIcon(Inbox),
      action: () => { hideGlobalMenu(); useShelf.setState({ paneId }); },
    });
    // G002: 空右键菜单也提供反选
    items.push({
      label: uiText('反选'),
      icon: menuIcon(ArrowRightLeft),
      shortcut: keyFor('file.invert-selection'),
      action: () => { actions.selectInvert(paneId); hideGlobalMenu(); },
    });
  } else {
    const hasSelection = selectedPaths.size > 0 || targetEntry !== null;

    // 1. 打开 (顶层,最常用)
    items.push({
      label: uiText('打开'), shortcut:keyFor('file.open'),
      icon: menuIcon(FolderOpen),
      action: () => {
        if (targetEntry) void useFileStore.getState().openEntry(paneId, targetEntry);
        hideGlobalMenu();
      },
    });

    // 2. 文件操作 (二级: 复制/剪切/粘贴)
    items.push({
      label: uiText('文件操作'),
      icon: menuIcon(Folder),
      submenu: [
        {
          label: uiText('复制'),
          icon: menuIcon(Copy),
          shortcut: keyFor('file.copy'),
          disabled: !hasSelection,
          action: () => { actions.copySelected(paneId); hideGlobalMenu(); },
        },
        {
          label: uiText('剪切'),
          icon: menuIcon(Scissors),
          shortcut: keyFor('file.cut'),
          disabled: !hasSelection,
          action: () => { actions.cutSelected(paneId); hideGlobalMenu(); },
        },
        {
          label: uiText('粘贴'),
          icon: menuIcon(ClipboardPaste),
          shortcut: keyFor('file.paste'),
          disabled: getCachedPlatform()!=='macos' && !clipboard?.paths.length,
          action: () => { void actions.pasteToPane(paneId); hideGlobalMenu(); },
        },
      ],
    });

    items.push({
      label: uiText('加入暂存区'), icon: menuIcon(Inbox), disabled: !hasSelection,
      action: () => { hideGlobalMenu(); void addToShelf(paneId, targetEntry); },
    });
    // 3. 打开方式 (二级: 多种打开方式)
    {
      const openSubmenu: MenuItem[] = [];
      if (targetEntry?.isDirectory) {
        openSubmenu.push({
          label: uiText('在另一栏打开'), icon: menuIcon(PanelsTopLeft),
          action: () => { hideGlobalMenu(); sendAcross(paneId, [targetEntry.path], 'open'); },
        });
        openSubmenu.push({
          label: uiText('在新标签页打开'),
          icon: menuIcon(Tags),
          action: () => {
            if (targetEntry) {
              const newTab = makeFolderTab(targetEntry.path, targetEntry.name);
              useLayoutStore.getState().pane.openTab(paneId, newTab);
            }
            hideGlobalMenu();
          },
        });
        openSubmenu.push({
          label: uiText('在新窗口中打开'),
          icon: menuIcon(PanelsTopLeft),
          action: () => {
            if (targetEntry) {
              void window.tabula.windows.open(targetEntry.path);
            }
            hideGlobalMenu();
          },
        });
      }
      if (targetEntry) {
        openSubmenu.push({
          label: uiText('在文件资源管理器中打开'),
          icon: menuIcon(Folder),
          action: () => {
            if (targetEntry) {
              void window.tabula.fs.showInFolder(targetEntry.path);
            }
            hideGlobalMenu();
          },
        });
      }
      if (targetEntry && !targetEntry.isDirectory) {
        openSubmenu.push({
          label: uiText('打开方式...'),
          icon: menuIcon(Zap),
          action: () => {
            if (targetEntry) {
              void window.tabula.fs.openWithDialog(targetEntry.path);
            }
            hideGlobalMenu();
          },
        });
      }
      if (openSubmenu.length > 0) {
        items.push({
          label: uiText('打开方式'),
          icon: menuIcon(ExternalLink),
          submenu: openSubmenu,
        });
      }
    }

    // 4. 编辑 (二级: 重命名 / 批量重命名 / 收藏 / 复制路径 / 复制到当前位置 / 发送到)
    {
      const editSubmenu: MenuItem[] = [];
      if (selectedPaths.size) editSubmenu.push({
        label:uiText('用所选项目新建文件夹'), icon:menuIcon(Folder), shortcut:keyFor('file.group-folder'),
        action:()=>{ requestGroupFolder(paneId); hideGlobalMenu(); },
      });

      editSubmenu.push({
        label: uiText('重命名'),
        icon: menuIcon(Pencil),
        shortcut: keyFor('file.rename'),
        disabled: selectedPaths.size !== 1 && !targetEntry,
        action: () => {
          if (targetEntry) {
            actions.beginRename(paneId, targetEntry.path);
          }
          hideGlobalMenu();
        },
      });

      if (selectedPaths.size >= 2) {
        editSubmenu.push({
          label: uiText('批量重命名'),
          icon: menuIcon(FilePenLine),
          action: () => {
            void import('../../command-dispatcher').then((m) =>
              m.runCommandById('file.batch-rename'),
            );
            hideGlobalMenu();
          },
        });
      }

      editSubmenu.push({
        label: uiText('复制路径'), shortcut:keyFor('file.copy-path'),
        icon: menuIcon(Link2),
        disabled: !hasSelection && !targetEntry,
        action: async () => {
          const paths = targetEntry && !selectedPaths.has(targetEntry.path) ? [targetEntry.path] : [...selectedPaths];
          if (paths.length > 0) {
            await window.tabula.fs.writeClipboard(paths.join('\n'));
            actions.showToast(uiText('路径已复制'), 'success', 1500);
          }
          hideGlobalMenu();
        },
      });

      editSubmenu.push({
        label: uiText('制作副本'),
        icon: menuIcon(Files),
        shortcut: keyFor('file.duplicate'),
        disabled: !hasSelection || !currentPath,
        action: () => {
          const paths=targetEntry && !selectedPaths.has(targetEntry.path) ? [targetEntry.path] : [...selectedPaths];
          if (paths.length) void actions.performBulk(paths,currentPath,'copy',paneId);
          hideGlobalMenu();
        },
      });

      for (const operation of ['copy', 'move'] as const) editSubmenu.push({
        label: operation === 'copy' ? uiText('复制到另一栏') : uiText('移动到另一栏'),
        icon: menuIcon(ArrowRightLeft),
        action: () => {
          hideGlobalMenu();
          sendAcross(paneId, targetEntry && !selectedPaths.has(targetEntry.path) ? [targetEntry.path] : [...selectedPaths], operation);
        },
      });
      editSubmenu.push({
        label: uiText('发送到...'),
        icon: menuIcon(Send),
        disabled: !hasSelection && !targetEntry,
        action: async () => {
          const srcPath = targetEntry?.path ?? (selectedPaths.size === 1 ? Array.from(selectedPaths)[0] : null);
          if (!srcPath) {
            hideGlobalMenu();
            return;
          }
          const targetDir = await window.tabula.fs.pickDirectory();
          if (targetDir) {
            const srcPaths = selectedPaths.size > 0 ? Array.from(selectedPaths) : [srcPath];
            const srcDir = srcPath.substring(0, srcPath.lastIndexOf(srcPath.includes('\\') ? '\\' : '/'));
            if (srcDir === targetDir) {
              actions.showToast(uiText('已在目标位置'), 'info', 1500);
            } else {
              void actions.performBulk(srcPaths, targetDir, 'copy', paneId);
            }
          }
          hideGlobalMenu();
        },
      });

      if (targetEntry) {
        if (!targetEntry.isDirectory) editSubmenu.push({
          label: uiText('收藏文件'), icon: menuIcon(Star),
          action: () => { hideGlobalMenu(); void togglePin(targetEntry.path, true); },
        });
        editSubmenu.push({
          label: targetEntry.isDirectory ? uiText('添加到收藏夹') : uiText('收藏所在目录'),
          icon: menuIcon(Star),
          action: () => {
            if (targetEntry) {
              const pathToFav = targetEntry.isDirectory ? targetEntry.path : currentPath;
              if (pathToFav) {
                const { addFavorite, isFavorite } = useFavoritesStore.getState();
                if (isFavorite(pathToFav)) {
                  actions.showToast(uiText('已在收藏夹中'), 'info', 1500);
                } else {
                  addFavorite(pathToFav, targetEntry.isDirectory ? targetEntry.name : undefined);
                  actions.showToast(uiText(`已添加到收藏夹`), 'success', 1500);
                }
              }
            }
            hideGlobalMenu();
          },
        });
      }

      items.push({
        label: uiText('编辑'),
        icon: menuIcon(Pencil),
        submenu: editSubmenu,
      });
    }

    // 5. 标签 (二级) — 已有逻辑
    {
      const entryPath = targetEntry!.path;
      const existingTags = getCachedTags(entryPath);
      const tagSubmenu: MenuItem[] = [];
      tagSubmenu.push({
        label: uiText('添加标签...'),
        icon: menuIcon(Tags),
        action: () => {
          window.dispatchEvent(new CustomEvent('tabula:add-tag', { detail: { path: entryPath } }));
          hideGlobalMenu();
        },
      });
      for (const preset of TAG_COLOR_PRESETS) {
        const alreadyTagged = existingTags.includes(preset.tag);
        tagSubmenu.push({
          label: alreadyTagged ? uiText`移除 ${preset.tag}` : uiText`标记为 ${preset.label}`,
          icon: alreadyTagged ? menuIcon(X) : preset.emoji,
          action: () => {
            if (alreadyTagged) {
              void removeTagForPath(entryPath, preset.tag);
              actions.showToast(uiText`已移除标签: ${preset.tag}`, 'success', 1500);
            } else {
              void addTagForPath(entryPath, preset.tag);
              actions.showToast(uiText`已添加标签: ${preset.tag}`, 'success', 1500);
            }
            hideGlobalMenu();
          },
        });
      }
      const nonPresetTags = existingTags.filter(
        (t) => !TAG_COLOR_PRESETS.some((p) => p.tag === t),
      );
      if (nonPresetTags.length > 0) {
        tagSubmenu.push({ label: '', divider: true });
        for (const tag of nonPresetTags) {
          tagSubmenu.push({
            label: uiText`移除 ${tag}`,
            icon: menuIcon(X),
            action: () => {
              void removeTagForPath(entryPath, tag);
              actions.showToast(uiText`已移除标签: ${tag}`, 'success', 1500);
              hideGlobalMenu();
            },
          });
        }
      }
      items.push({
        label: uiText('标签'),
        icon: menuIcon(Tags),
        submenu: tagSubmenu,
      });
    }

    // 6. 压缩/解压 (二级) — 已有逻辑
    if (hasSelection) {
      const archiveSubmenu: MenuItem[] = [];
      archiveSubmenu.push({
        label: uiText('压缩为 ZIP…'),
        icon: menuIcon(Archive),
        action: () => {
          if (selectedPaths.size > 0) {
            void useFileStore.getState().startCompress(Array.from(selectedPaths), paneId);
          }
          hideGlobalMenu();
        },
      });
      for (const format of ['tar', 'tgz'] as const) archiveSubmenu.push({ label: uiText`压缩为 ${format.toUpperCase()}…`, icon: menuIcon(Archive), action: () => { void useFileStore.getState().startCompress([...selectedPaths], paneId, format); hideGlobalMenu(); } });
      const archivePath = targetEntry && !targetEntry.isDirectory && /\.(zipx?|7z|rar|tar|tgz|tar\.gz)$/i.test(targetEntry.path) ? targetEntry.path : null;
      if (archivePath) {
        archiveSubmenu.push({
          label: uiText('解压到…'),
          icon: menuIcon(PackageOpen),
          action: () => {
            void useFileStore.getState().startExtract(archivePath, undefined, paneId);
            hideGlobalMenu();
          },
        });
        if (currentPath) {
          archiveSubmenu.push({
            label: uiText('解压到此处'),
            icon: menuIcon(FolderOpen),
            action: () => {
              void useFileStore.getState().startExtract(archivePath, currentPath, paneId);
              hideGlobalMenu();
            },
          });
        }
      }
      if (targetEntry && !targetEntry.isDirectory && isArchiveFile(targetEntry.path)) {
        archiveSubmenu.push({ label: '', divider: true });
        if (archiveApplicationsLoading) archiveSubmenu.push({ label: uiText('正在查询系统应用…'), disabled: true });
        else if (archiveApplicationsError) archiveSubmenu.push({ label: uiText('无法读取系统应用'), disabled: true });
        else if (archiveApplications?.length === 0) archiveSubmenu.push({ label: uiText('未找到系统关联的应用'), disabled: true });
        for (const app of archiveApplications ?? []) archiveSubmenu.push({ label: uiText`使用 ${app.name} 打开`, icon: menuIcon(ExternalLink), action: () => {
          void window.tabula.fs.openWithArchiveApplication(targetEntry.path, app.id).then(result => {
            if (result?.method === 'system-chooser') actions.showToast(uiText('请在系统窗口中选择应用并按提示确认'), 'info', 5000);
          }).catch(error => actions.showToast(uiText`打开失败: ${String(error)}`, 'error', 4000));
          hideGlobalMenu();
        } });
        archiveSubmenu.push({ label: uiText('使用其他应用打开…'), icon: menuIcon(ExternalLink), action: () => {
          void window.tabula.fs.openWithDialog(targetEntry.path).catch(error => actions.showToast(uiText`打开方式失败: ${String(error)}`, 'error', 4000));
          hideGlobalMenu();
        } });
      }
      items.push({
        label: uiText('压缩/解压'),
        icon: menuIcon(Archive),
        submenu: archiveSubmenu,
      });
      const commands = args.extractCommands;
      if (commands && targetEntry && !targetEntry.isDirectory && commands.path === targetEntry.path) {
        const submenu: MenuItem[] = [];
        if (commands.loading) submenu.push({ label: uiText('正在读取系统解压菜单…'), disabled: true });
        else if (commands.error) submenu.push({ label: uiText('无法读取系统解压菜单，请重试'), disabled: true });
        else if (!commands.items.length) submenu.push({ label: uiText('未找到可用的系统解压命令'), disabled: true });
        let lastTool: string | undefined;
        for (const { id, tool, label } of commands.items) {
          if (lastTool && lastTool !== tool) submenu.push({ label: '', divider: true });
          lastTool = tool;
          submenu.push({
            label, title: tool + ' · ' + label, shortcut: tool, icon: menuIcon(PackageOpen),
            action: async () => {
              hideGlobalMenu();
              try {
                await window.tabula.archive.invokeExtractCommand(targetEntry.path, id);
                actions.showToast(uiText('已交给 ') + tool + uiText(' 解压'), 'info', 2500);
                actions.requestRefresh(paneId);
              } catch (error) {
                actions.showToast(error instanceof Error ? error.message : String(error), 'error', 4500);
              }
            },
          });
        }
        items.push({ label: uiText('快速解压到'), icon: menuIcon(PackageOpen), submenu });
      }
    }

    // 7. 计算 (二级: 文件夹大小 / SHA-256)
    {
      const computeSubmenu: MenuItem[] = [];
      if (targetEntry?.isDirectory) {
        computeSubmenu.push({
          label: uiText('计算文件夹大小'),
          icon: menuIcon(ChartNoAxesCombined),
          action: () => {
            if (targetEntry) {
              const path = targetEntry.path;
              const toastId = actions.showToast(uiText('正在计算…'), 'info', 0);
              void window.tabula.fs.getDirSize(path).then((startRes) => {
                if (!startRes.ok) {
                  actions.dismissToast(toastId);
                  actions.showToast(uiText`启动失败: ${startRes.error.message}`, 'error', 3000);
                  return;
                }
                const { jobId } = startRes.data;
                const unsub = window.tabula.fs.onDirSizeProgress((p) => {
                  if (p.jobId !== jobId) return;
                  if (p.done) {
                    actions.dismissToast(toastId);
                    unsub();
                    if (p.cancelled) {
                      actions.showToast(uiText('已取消'), 'info', 1500);
                    } else if (p.error) {
                      actions.showToast(uiText`计算失败: ${p.error}`, 'error', 3000);
                    } else {
                      actions.showToast(
                        uiText`大小: ${formatSize(p.totalBytes)} · 文件: ${p.processedEntries}`,
                        'success',
                        3000,
                      );
                    }
                  }
                });
              });
            }
            hideGlobalMenu();
          },
        });
      }
      if (targetEntry && !targetEntry.isDirectory) {
        computeSubmenu.push({
          label: uiText('计算 SHA-256'),
          icon: menuIcon(Hash),
          action: () => {
            if (targetEntry) {
              const p = targetEntry.path;
              const toastId = actions.showToast(uiText('正在计算 SHA-256…'), 'info', 0);
              void window.tabula.fs.checksum({ path: p, algorithm: 'sha256' }).then((result) => {
                actions.dismissToast(toastId);
                if (result.ok) {
                  const { hash } = result.data;
                  void window.tabula.fs.writeClipboard(hash);
                  actions.showToast(uiText('SHA-256 已复制到剪贴板'), 'success', 2000);
                  // eslint-disable-next-line no-alert
                  window.alert(
                    uiText`SHA-256\n${hash}\n\n(已自动复制到剪贴板,可粘贴到校验工具)`,
                  );
                } else {
                  actions.showToast(uiText`计算失败: ${result.error.message}`, 'error', 3000);
                }
              });
            }
            hideGlobalMenu();
          },
        });
      }
      if (computeSubmenu.length > 0) {
        items.push({
          label: uiText('计算'),
          icon: menuIcon(Calculator),
          submenu: computeSubmenu,
        });
      }
    }

    items.push({ label: '', divider: true });

    // 8. G002: 反选 — 与选择相关,留在顶层(高频)
    items.push({
      label: uiText('反选'),
      icon: menuIcon(ArrowRightLeft),
      shortcut: keyFor('file.invert-selection'),
      action: () => { actions.selectInvert(paneId); hideGlobalMenu(); },
    });

    // 9. G010: 锁定/解锁 — 顶层(高频)
    {
      const targetPaths: string[] = [];
      if (selectedPaths.size > 0) {
        targetPaths.push(...selectedPaths);
      } else if (targetEntry) {
        targetPaths.push(targetEntry.path);
      }
      const firstPath = targetPaths[0];
      const cachedMode = firstPath ? getCachedReadonly(firstPath) : undefined;
      const { label } = resolveLockMenuLabel(cachedMode);
      const anyWritable = cachedMode === undefined ? true : !isReadOnly(cachedMode);
      items.push({
        label,
        icon: menuIcon(anyWritable ? LockKeyhole : LockKeyholeOpen),
        disabled: targetPaths.length === 0,
        action: async () => {
          let succeeded = 0;
          let failed = 0;
          for (const p of targetPaths) {
            const statRes = await window.tabula.fs.stat(p);
            if (!statRes.ok) {
              failed++;
              continue;
            }
            const nextReadonly = anyWritable;
            const r = await window.tabula.fs.setPermissions({ path: p, readonly: nextReadonly });
            if (r.ok) {
              const updated = await window.tabula.fs.stat(p);
              if (updated.ok) setCachedReadonly(p, updated.data.mode);
              succeeded++;
            } else {
              failed++;
            }
          }
          if (failed === 0) {
            actions.showToast(
              uiText`已${anyWritable ? uiText('锁定') : uiText('解锁')} ${succeeded} 项`,
              'success',
              1500,
            );
          } else if (succeeded === 0) {
            actions.showToast(
              uiText`${anyWritable ? uiText('锁定') : uiText('解锁')}失败 (${failed} 项)`,
              'error',
              3000,
            );
          } else {
            actions.showToast(
              uiText`${anyWritable ? uiText('锁定') : uiText('解锁')} ${succeeded} 项,${failed} 项失败`,
              'warn',
              3000,
            );
          }
          hideGlobalMenu();
        },
      });
    }

    items.push({ label: '', divider: true });

    for (const permanent of [false, true]) {
      const command = permanent ? 'file.delete-permanent' : 'file.delete';
      items.push({
        label: permanent ? uiText('永久删除') : uiText('移到回收站'),
        icon: menuIcon(permanent ? Shredder : Trash2),
        shortcut: shortcutLabel(bindings.get(command), getCachedPlatform()) ?? undefined,
        danger: true,
        disabled: !hasSelection,
        action: () => {
          hideGlobalMenu();
          requestMenuDelete(paneId, selectedPaths, permanent);
        },
      });
    }

    items.push({ label: '', divider: true });

    // Native shortcuts and filesystem links have different semantics.
    {
      const singlePath = targetEntry?.path ?? (selectedPaths.size === 1 ? Array.from(selectedPaths)[0] : null);
      const platform=getCachedPlatform();
      const paths=selectedPaths.size ? [...selectedPaths] : singlePath ? [singlePath] : [];
      if (platform==='windows'||platform==='macos') items.push({
        label: platform==='macos'?uiText('制作替身'):uiText('创建快捷方式'),
        icon: menuIcon(Link2), disabled: !paths.length || !currentPath,
        action: () => { hideGlobalMenu(); void createShortcuts(paths,currentPath); },
      });
      items.push({
        label: uiText('创建符号链接'),
        icon: menuIcon(Link2),
        disabled: !singlePath,
        action: () => {
          if (singlePath) {
            window.dispatchEvent(
              new CustomEvent('tabula:create-symlink', { detail: { paneId, sourcePath: singlePath } }),
            );
          }
          hideGlobalMenu();
        },
      });
    }

    items.push({ label: '', divider: true });

    // 12. 属性 (顶层,常驻)
    items.push({
      label: uiText('属性'), shortcut:keyFor('file.properties'),
      icon: menuIcon(Info),
      action: () => {
        if (targetEntry) {
          window.dispatchEvent(
            new CustomEvent('tabula:show-properties', {
              detail: { paneId, entry: targetEntry },
            }),
          );
        }
        hideGlobalMenu();
      },
    });
  }

  return items;
}

function formatSize(bytes: number): string {
  if (bytes === 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(bytes) / Math.log(1024));
  return `${(bytes / Math.pow(1024, i)).toFixed(2)} ${units[i]}`;
}
