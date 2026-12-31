import { useEffect, useRef, useState } from 'react';
import { File, Folder, Inbox, X } from 'lucide-react';
import { uiText } from '@tabula/core/locale';
import type { ShelfReference, ShelfRow, ToolMethods } from '@tabula/bridge';
import { useFileStore } from '../../stores/file-store';
import { basename, parentPath, sameFilePath } from '../../stores/file/paths';
import { shelfRefs, shelfSelection, useShelf } from '../../stores/file/shelf';
import './Organizer.css';
import './FileShelf.css';

const labels = {
  ready: uiText('可用'), missing: uiText('已丢失'), offline: uiText('离线或无法访问'),
  replaced: uiText('同名文件已替换'), unsupported: uiText('不支持链接或特殊文件'), recursive: uiText('目标位于源目录内'),
};

async function inspect(sources: ShelfReference[], destination?: string) {
  const result = await window.tabula.tools.run('shelfPlan', { sources, destination });
  if (!result.ok) throw Error(result.error.message);
  return result.data;
}

export default function FileShelf({ paneId }: { paneId: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const close = () => useShelf.setState({ paneId: null });
  const [destination, setDestination] = useState(() => {
    const path = useFileStore.getState().panes[paneId]?.currentPath;
    return path && !/^(trash|tabula):/.test(path) ? path : '';
  });
  const hasSelection = useFileStore(s => !!s.panes[paneId]?.selectedPaths.size);
  const [rows, setRows] = useState<ShelfRow[]>([]);
  const [selected, setSelected] = useState(new Set<string>());
  const [preview, setPreview] = useState<ShelfRow[]>();
  const [skipped, setSkipped] = useState(new Set<string>());
  const [busy, setBusy] = useState(true);
  const [message, setMessage] = useState('');
  const sequence = useRef(0);

  async function update(edit?: ToolMethods['shelfEdit']['input'], notice = '') {
    const request = ++sequence.current;
    setBusy(true);
    setMessage(notice);
    setPreview(undefined);
    try {
      const next = await inspect(await shelfRefs(edit));
      if (sequence.current !== request) return;
      setRows(next);
      setSelected(new Set());
    } catch (error) { setMessage(String(error)); }
    finally { if (sequence.current === request) setBusy(false); }
  }
  useEffect(() => {
    dialog.current?.showModal();
    void update();
    return () => { sequence.current++; };
  }, []);

  const remove = (remove: string[]) => void update({ remove });
  const ready = (preview ?? []).filter(row => row.destination && !skipped.has(row.source.path));
  const all = !!rows.length && rows.length === selected.size;
  const choose = (values: Set<string>, path: string, checked: boolean) => {
    const next = new Set(values);
    if (checked) next.add(path);
    else next.delete(path);
    return next;
  };
  async function plan() {
    setBusy(true);
    setMessage('');
    try {
      const sources = rows.filter(row => !selected.size || selected.has(row.source.path)).map(row => row.source);
      setPreview(await inspect(sources, destination));
      setSkipped(new Set());
    } catch (error) { setMessage(String(error)); }
    finally { setBusy(false); }
  }
  async function copy() {
    if (!preview || !ready.length || busy) return;
    setBusy(true);
    try {
      const current = await inspect(preview.map(row => row.source), destination);
      if (JSON.stringify(current) !== JSON.stringify(preview)) {
        setPreview(current);
        setMessage(uiText('来源或目标已变化，请重新确认预演'));
        return;
      }
      const result = await window.tabula.fs.copy({
        sources: ready.map(row => row.source.path), destination, overwrite: false,
        destinations: ready.map(row => row.destination!), expectedSources: ready.map(row => row.version!),
      });
      if (!result.ok) throw Error(result.error.message);
      const files = useFileStore.getState();
      for (const [id, pane] of Object.entries(files.panes)) {
        if (pane.currentPath && sameFilePath(pane.currentPath, destination)) void files.refresh(id, true);
      }
      await update(undefined, uiText('已复制 ') + ready.length + uiText(' 项，暂存区已保留'));
    } catch (error) { setMessage(String(error)); }
    finally { setBusy(false); }
  }

  return <dialog ref={dialog} className="ui-surface organizer-dialog daily-body file-shelf" aria-label={uiText('暂存区')}
    onCancel={event => { event.preventDefault(); if (!busy || !preview) close(); }}
    onKeyDown={event => {
      if (event.key !== 'Delete') return;
      event.stopPropagation();
      event.preventDefault();
      if (!busy && !preview && selected.size && !event.repeat) remove([...selected]);
    }}>
    <header><button aria-label={uiText('关闭暂存区')} disabled={busy && !!preview} onClick={close}><X size={14}/></button>
      <strong>{preview ? uiText('复制预演') : uiText('暂存区')} · {(preview ?? rows).length}</strong></header>
    {!preview && <div className="daily-line">
      <button disabled={busy || !hasSelection} onClick={() => void update({ add: shelfSelection(paneId) })}>{uiText('加入当前选择')}</button>
      <button disabled={busy || !rows.length} onClick={() => void update()}>{uiText('检查来源')}</button>
      <button disabled={busy || !selected.size} onClick={() => remove([...selected])}>{uiText('从暂存区移除')}</button>
      <button disabled={busy || !rows.length} onClick={() => remove(rows.map(row => row.source.path))}>{uiText('清空暂存区')}</button>
    </div>}
    {!!rows.length && <div className="shelf-head">
      {!preview && <input type="checkbox" aria-label={uiText('全选')} checked={all} disabled={busy}
        onChange={() => setSelected(new Set(all ? [] : rows.map(row => row.source.path)))}/>}
      <span>{uiText('名称与来源')}</span><span>{preview ? uiText('目标名称') : uiText('来源状态')}</span>
    </div>}
    <div className="daily-scroll">
      {!busy && !rows.length && <div className="shelf-empty"><Inbox size={30}/>{uiText('在文件列表中右键选择“加入暂存区”，也可以加入当前选择。')}</div>}
      {(preview ?? rows).map(row => {
        const { path, isDirectory } = row.source;
        const Icon = isDirectory ? Folder : File;
        return <div className="daily-row shelf-row" key={path}>
          {!preview && <input type="checkbox" aria-label={path} disabled={busy} checked={selected.has(path)}
            onChange={e => setSelected(choose(selected, path, e.target.checked))}/>}
          <Icon size={17}/>
          <span title={path}>{basename(path)}<small>{parentPath(path)}</small></span>
          {preview && row.destination
            ? <span className={skipped.has(path) ? 'shelf-skipped' : 'will-copy'} title={row.destination}>{basename(row.destination)}</span>
            : <b className={row.state === 'ready' ? '' : 'shelf-issue'}>{labels[row.state]}</b>}
          {preview && row.conflict && <select aria-label={uiText('同名处理') + ' · ' + path} disabled={busy}
            value={skipped.has(path) ? 'skip' : 'keep'} onChange={e => setSkipped(choose(skipped, path, e.target.value === 'skip'))}>
            <option value="keep">{uiText('保留两份')}</option><option value="skip">{uiText('跳过')}</option>
          </select>}
          {!preview && <button disabled={busy || row.state !== 'ready'} onClick={() => {
            close(); void useFileStore.getState().revealInPane(paneId, path);
          }}>{uiText('定位')}</button>}
        </div>;
      })}
    </div>
    <div className="daily-line shelf-target"><span>{uiText('复制到')}</span>
      <strong title={destination}>{destination || uiText('请选择目标目录')}</strong>
      {!preview && <button disabled={busy} onClick={async () => {
        const folder = await window.tabula.fs.pickDirectory();
        if (folder) { setDestination(folder); setMessage(''); }
      }}>{uiText('选择目录')}</button>}
    </div>
    <small>{preview ? uiText('只复制可用项，保留目标中的原文件。') : uiText('移除、清空和 Delete 只移除引用。来源被替换后，请重新加入。')}</small>
    <div className="daily-line">
      <span role="status">{busy ? uiText('处理中…') : message}</span>
      {preview ? <>
        <button disabled={busy} onClick={() => void update()}>{uiText('返回暂存区')}</button>
        <button className="daily-go" disabled={busy || !ready.length} onClick={() => void copy()}>{uiText('确认复制')} · {ready.length}</button>
      </> : <button className="daily-go" disabled={busy || !rows.length || !destination} onClick={() => void plan()}>
        {uiText('复制到这里')} · {selected.size || rows.length} · {uiText('预演')}
      </button>}
    </div>
  </dialog>;
}
